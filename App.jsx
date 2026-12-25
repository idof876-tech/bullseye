import React, { useEffect, useRef, useState } from "react";
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  updateDoc,
  addDoc,
  serverTimestamp,
  getDocs,
  deleteDoc,
  increment,
} from "firebase/firestore";
import { db, ensureSignedIn } from "./firebase";
import {
  evaluateGuess,
  DIFFICULTY_LEVELS,
  DEFAULT_HIT_THRESHOLD,
} from "./gameLogic";

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

const CONFETTI_COLORS = ["#f43f5e", "#22c55e", "#3b82f6", "#eab308", "#a855f7", "#06b6d4"];

export default function App() {
  const [user, setUser] = useState(null);
  const [roomId, setRoomId] = useState("");
  const [joinInput, setJoinInput] = useState("");
  const [difficulty, setDifficulty] = useState(DEFAULT_HIT_THRESHOLD);
  const [room, setRoom] = useState(null);
  const [mySecret, setMySecret] = useState(null);
  const [opponentSecret, setOpponentSecret] = useState(null);
  const [guesses, setGuesses] = useState([]);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [ripples, setRipples] = useState([]);
  const boardRef = useRef(null);
  const autoJoinedRef = useRef(false);

  useEffect(() => {
    ensureSignedIn()
      .then(setUser)
      .catch(() => setError("שגיאה בהתחברות ל-Firebase"));
  }, []);

  // הצטרפות אוטומטית מקישור הזמנה (?room=CODE)
  useEffect(() => {
    if (!user || autoJoinedRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get("room");
    if (roomParam) {
      autoJoinedRef.current = true;
      const code = roomParam.trim().toUpperCase();
      setJoinInput(code);
      handleJoinRoom(code);
    }
  }, [user]);

  useEffect(() => {
    if (!roomId || !user) return;

    const roomRef = doc(db, "rooms", roomId);
    const unsubRoom = onSnapshot(roomRef, async (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      setRoom(data);

      if (data.status === "finished") {
        const oppId = data.hostId === user.uid ? data.guestId : data.hostId;
        if (oppId) {
          const oppSnap = await getDoc(doc(db, "rooms", roomId, "secrets", oppId));
          if (oppSnap.exists()) setOpponentSecret(oppSnap.data());
        }
      } else {
        setOpponentSecret(null);
      }
    });

    const q = query(
      collection(db, "rooms", roomId, "guesses"),
      orderBy("createdAt", "asc")
    );
    const unsubGuesses = onSnapshot(q, (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setGuesses(list);
    });

    return () => {
      unsubRoom();
      unsubGuesses();
    };
  }, [roomId, user]);

  useEffect(() => {
    if (!roomId || !user || !room || !mySecret || room.status !== "playing") return;

    const pendingFromOpponent = guesses.find(
      (g) => g.by !== user.uid && g.score === null
    );
    if (!pendingFromOpponent) return;

    const hitThreshold = room.hitThreshold || DEFAULT_HIT_THRESHOLD;
    const result = evaluateGuess(
      mySecret,
      {
        x: pendingFromOpponent.x,
        y: pendingFromOpponent.y,
      },
      hitThreshold
    );

    const guessRef = doc(db, "rooms", roomId, "guesses", pendingFromOpponent.id);
    updateDoc(guessRef, {
      score: result.score,
      color: result.color,
      label: result.label,
      isBullseye: result.isBullseye,
    });

    const roomRef = doc(db, "rooms", roomId);
    if (result.isBullseye) {
      const winnerField =
        pendingFromOpponent.by === room.hostId ? "hostWins" : "guestWins";
      updateDoc(roomRef, {
        status: "finished",
        winner: pendingFromOpponent.by,
        [winnerField]: increment(1),
      });
    } else {
      updateDoc(roomRef, { turn: user.uid });
    }
  }, [guesses, mySecret, room, roomId, user]);

  async function handleCreateRoom() {
    if (!user) return;
    setError("");
    const code = generateRoomCode();
    await setDoc(doc(db, "rooms", code), {
      hostId: user.uid,
      guestId: null,
      hostReady: false,
      guestReady: false,
      hostWins: 0,
      guestWins: 0,
      hitThreshold: difficulty,
      status: "waiting",
      turn: user.uid,
      winner: null,
      createdAt: serverTimestamp(),
    });
    setRoomId(code);
  }

  async function handleJoinRoom(codeOverride) {
    const rawCode = typeof codeOverride === "string" ? codeOverride : joinInput;
    if (!user || !rawCode.trim()) return;
    setError("");
    const code = rawCode.trim().toUpperCase();
    const roomRef = doc(db, "rooms", code);
    const snap = await getDoc(roomRef);

    if (!snap.exists()) {
      setError("החדר לא נמצא");
      return;
    }
    const data = snap.data();
    if (data.hostId !== user.uid && data.guestId && data.guestId !== user.uid) {
      setError("החדר כבר מלא");
      return;
    }
    if (!data.guestId && data.hostId !== user.uid) {
      await updateDoc(roomRef, {
        guestId: user.uid,
        status: "placing",
      });
    }
    setRoomId(code);
  }

  function triggerRipple(x, y) {
    const id = Date.now() + Math.random();
    setRipples((prev) => [...prev, { id, x, y }]);
    setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 550);
  }

  async function handleBoardClick(e) {
    if (!room || !user || !boardRef.current) return;
    const rect = boardRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;

    const isHost = room.hostId === user.uid;
    const myReady = isHost ? room.hostReady : room.guestReady;

    if ((room.status === "placing" || room.status === "waiting") && !myReady) {
      triggerRipple(x, y);
      setMySecret({ x, y });
      await setDoc(doc(db, "rooms", roomId, "secrets", user.uid), {
        x,
        y,
        updatedAt: serverTimestamp(),
      });
      const bothReady = isHost ? room.guestReady : room.hostReady;
      await updateDoc(doc(db, "rooms", roomId), {
        [isHost ? "hostReady" : "guestReady"]: true,
        ...(bothReady ? { status: "playing", turn: room.hostId } : {}),
      });
      return;
    }

    const waitingForScore = guesses.some((g) => g.score === null);
    if (room.status === "playing" && room.turn === user.uid && !waitingForScore) {
      triggerRipple(x, y);
      await addDoc(collection(db, "rooms", roomId, "guesses"), {
        by: user.uid,
        x,
        y,
        score: null,
        color: "#64748b",
        label: "...",
        isBullseye: false,
        createdAt: serverTimestamp(),
      });
    }
  }

  async function handleRematch() {
    if (!roomId) return;
    const guessesSnap = await getDocs(collection(db, "rooms", roomId, "guesses"));
    for (const d of guessesSnap.docs) {
      await deleteDoc(d.ref);
    }
    setMySecret(null);
    setOpponentSecret(null);
    await updateDoc(doc(db, "rooms", roomId), {
      hostReady: false,
      guestReady: false,
      status: "placing",
      winner: null,
      turn: room.hostId,
    });
  }

  function getInviteUrl() {
    return `${window.location.origin}/?room=${roomId}`;
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(getInviteUrl());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback אם clipboard לא זמין
      prompt("העתק את הקישור:", getInviteUrl());
    }
  }

  function handleWhatsAppShare() {
    const text = `בוא לשחק איתי בול פגיעה! לחץ להצטרפות ישירה לחדר ${roomId}:
${getInviteUrl()}`;
    window.open(
      `https://wa.me/?text=${encodeURIComponent(text)}`,
      "_blank",
      "noopener,noreferrer"
    );
  }

  if (!roomId || !room) {
    return (
      <div className="app">
        <h1>בול פגיעה</h1>
        <div className="card">
          <div className="difficulty-group">
            <span className="difficulty-label">רמת קושי לחדר חדש:</span>
            <div className="difficulty-buttons">
              {DIFFICULTY_LEVELS.map((lvl) => (
                <button
                  key={lvl.id}
                  type="button"
                  className={
                    difficulty === lvl.threshold ? "diff-btn active" : "diff-btn"
                  }
                  onClick={() => setDifficulty(lvl.threshold)}
                >
                  {lvl.label}
                </button>
              ))}
            </div>
          </div>

          <button onClick={handleCreateRoom}>פתח חדר חדש</button>

          <input
            placeholder="קוד חדר"
            value={joinInput}
            onChange={(e) => setJoinInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && joinInput.trim()) {
                handleJoinRoom();
              }
            }}
            maxLength={5}
          />
          <button className="secondary" onClick={() => handleJoinRoom()}>
            הצטרף לחדר
          </button>
          {error && <p className="error">{error}</p>}
        </div>
      </div>
    );
  }

  const isHost = room.hostId === user.uid;
  const myReady = isHost ? room.hostReady : room.guestReady;
  const myGuesses = guesses.filter((g) => g.by === user.uid);
  const opponentGuesses = guesses.filter((g) => g.by !== user.uid);
  const lastMyGuess = myGuesses[myGuesses.length - 1];

  const myWins = isHost ? room.hostWins || 0 : room.guestWins || 0;
  const oppWins = isHost ? room.guestWins || 0 : room.hostWins || 0;

  const winnerGuessesCount =
    room.status === "finished"
      ? guesses.filter((g) => g.by === room.winner).length
      : 0;

  const diffObj =
    DIFFICULTY_LEVELS.find((l) => l.threshold === room.hitThreshold) ||
    DIFFICULTY_LEVELS[1];

  let statusText = "";
  if (room.status === "waiting") {
    statusText = myReady
      ? "הנקודה שלך נשמרה — ממתינים לחבר שיצטרף..."
      : "בחר נקודה סודית על הלוח ושלח לחבר קישור או קוד";
  } else if (room.status === "placing") {
    statusText = myReady
      ? "ממתינים שהיריב יציב את הנקודה שלו..."
      : "לחץ על הלוח כדי להציב את הנקודה הסודית שלך";
  } else if (room.status === "playing") {
    statusText =
      room.turn === user.uid ? "התור שלך! לחץ על הלוח לנחש" : "התור של היריב...";
  } else if (room.status === "finished") {
    statusText =
      room.winner === user.uid
        ? `בול! ניצחת את הסיבוב ב-${winnerGuessesCount} ניחושים!`
        : `היריב פגע בול ב-${winnerGuessesCount} ניחושים!`;
  }

  const showConfetti = room.status === "finished" && room.winner === user.uid;

  return (
    <div className="app">
      {showConfetti && (
        <div className="confetti-container" aria-hidden="true">
          {Array.from({ length: 28 }).map((_, i) => (
            <span
              key={i}
              className="confetti-piece"
              style={{
                left: `${(i * 3.6) % 100}%`,
                backgroundColor: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
                animationDelay: `${(i % 7) * 0.15}s`,
                animationDuration: `${2.2 + (i % 5) * 0.3}s`,
              }}
            />
          ))}
        </div>
      )}

      <div className="top-bar">
        <div className="room-badge">חדר: {roomId}</div>
        <div className="score-badge">
          אתה: {myWins} | יריב: {oppWins}
        </div>
        <div className="meta-badge">רמה: {diffObj.label}</div>
      </div>

      {room.status === "waiting" && (
        <div className="share-row">
          <button type="button" className="share-btn copy" onClick={handleCopyLink}>
            {copied ? "הקישור הועתק!" : "העתק קישור"}
          </button>
          <button
            type="button"
            className="share-btn whatsapp"
            onClick={handleWhatsAppShare}
          >
            שתף בווצאפ
          </button>
        </div>
      )}

      <p className="status">{statusText}</p>

      {(room.status === "playing" || room.status === "finished") && (
        <div className="guess-counter">
          הניחושים שלך: {myGuesses.length}
          {room.status === "finished" && (
            <span> · ניחושי יריב: {opponentGuesses.length}</span>
          )}
        </div>
      )}

      <div className="board" ref={boardRef} onClick={handleBoardClick}>
        {ripples.map((r) => (
          <span
            key={r.id}
            className="ripple"
            style={{
              left: `${r.x * 100}%`,
              top: `${r.y * 100}%`,
            }}
          />
        ))}

        {myGuesses.map((g) => (
          <div
            key={g.id}
            className="dot guess"
            style={{
              left: `${g.x * 100}%`,
              top: `${g.y * 100}%`,
              background: g.color || "#64748b",
            }}
          >
            {g.score !== null ? g.score : "..."}
          </div>
        ))}

        {room.status === "finished" &&
          opponentGuesses.map((g) => (
            <div
              key={g.id}
              className="dot guess opponent-guess"
              title="ניחוש יריב"
              style={{
                left: `${g.x * 100}%`,
                top: `${g.y * 100}%`,
                background: g.color || "#64748b",
              }}
            >
              {g.score !== null ? g.score : "..."}
            </div>
          ))}

        {mySecret && room.status !== "playing" && (
          <div
            className="dot secret"
            style={{
              left: `${mySecret.x * 100}%`,
              top: `${mySecret.y * 100}%`,
            }}
          />
        )}

        {opponentSecret && room.status === "finished" && (
          <div
            className="dot opponent-secret"
            style={{
              left: `${opponentSecret.x * 100}%`,
              top: `${opponentSecret.y * 100}%`,
            }}
          />
        )}
      </div>

      {lastMyGuess && lastMyGuess.score !== null && room.status === "playing" && (
        <div className="last-feedback" style={{ color: lastMyGuess.color }}>
          {lastMyGuess.label} ({lastMyGuess.score})
        </div>
      )}

      {room.status === "finished" && (
        <div className="finished-area">
          <div className="legend">
            <span>● ניחוש שלך</span>
            <span className="legend-opp">◌ ניחוש יריב (מסגרת מקווקוות)</span>
          </div>
          <button onClick={handleRematch}>סיבוב חוזר</button>
        </div>
      )}
    </div>
  );
}
