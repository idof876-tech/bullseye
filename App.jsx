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
} from "firebase/firestore";
import { db, ensureSignedIn } from "./firebase";
import { evaluateGuess } from "./gameLogic";

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [roomId, setRoomId] = useState("");
  const [joinInput, setJoinInput] = useState("");
  const [room, setRoom] = useState(null);
  const [mySecret, setMySecret] = useState(null);
  const [opponentSecret, setOpponentSecret] = useState(null);
  const [guesses, setGuesses] = useState([]);
  const [error, setError] = useState("");
  const boardRef = useRef(null);

  useEffect(() => {
    ensureSignedIn()
      .then(setUser)
      .catch(() => setError("שגיאה בהתחברות ל-Firebase"));
  }, []);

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

    const result = evaluateGuess(mySecret, {
      x: pendingFromOpponent.x,
      y: pendingFromOpponent.y,
    });

    const guessRef = doc(db, "rooms", roomId, "guesses", pendingFromOpponent.id);
    updateDoc(guessRef, {
      score: result.score,
      color: result.color,
      label: result.label,
      isBullseye: result.isBullseye,
    });

    const roomRef = doc(db, "rooms", roomId);
    updateDoc(
      roomRef,
      result.isBullseye
        ? { status: "finished", winner: pendingFromOpponent.by }
        : { turn: user.uid }
    );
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
      status: "waiting",
      turn: user.uid,
      winner: null,
      createdAt: serverTimestamp(),
    });
    setRoomId(code);
  }

  async function handleJoinRoom() {
    if (!user || !joinInput.trim()) return;
    setError("");
    const code = joinInput.trim().toUpperCase();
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

  async function handleBoardClick(e) {
    if (!room || !user || !boardRef.current) return;
    const rect = boardRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;

    const isHost = room.hostId === user.uid;
    const myReady = isHost ? room.hostReady : room.guestReady;

    if ((room.status === "placing" || room.status === "waiting") && !myReady) {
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

  if (!roomId || !room) {
    return (
      <div className="app">
        <h1>בול פגיעה</h1>
        <div className="card">
          <button onClick={handleCreateRoom}>פתח חדר חדש</button>
          <input
            placeholder="קוד חדר"
            value={joinInput}
            onChange={(e) => setJoinInput(e.target.value)}
            maxLength={5}
          />
          <button className="secondary" onClick={handleJoinRoom}>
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
  const lastMyGuess = myGuesses[myGuesses.length - 1];

  let statusText = "";
  if (room.status === "waiting") {
    statusText = myReady
      ? "הנקודה שלך נשמרה — ממתינים לחבר שיצטרף..."
      : "בחר נקודה סודית על הלוח ושלח את קוד החדר לחבר";
  } else if (room.status === "placing") {
    statusText = myReady
      ? "ממתינים שהיריב יציב את הנקודה שלו..."
      : "לחץ על הלוח כדי להציב את הנקודה הסודית שלך";
  } else if (room.status === "playing") {
    statusText =
      room.turn === user.uid ? "התור שלך! לחץ על הלוח לנחש" : "התור של היריב...";
  } else if (room.status === "finished") {
    statusText =
      room.winner === user.uid ? "בול! ניצחת את הסיבוב!" : "היריב פגע בול!";
  }

  return (
    <div className="app">
      <div className="room-badge">חדר: {roomId}</div>
      <p className="status">{statusText}</p>

      <div className="board" ref={boardRef} onClick={handleBoardClick}>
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
        <div style={{ marginTop: 16 }}>
          <button onClick={handleRematch}>סיבוב חוזר</button>
        </div>
      )}
    </div>
  );
}
