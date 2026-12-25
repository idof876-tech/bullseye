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

// קודי חדר: מילה בעברית + ספרה, למשל בננה3, ארטיק2, תפוח5
const ROOM_WORDS = [
  "בננה", "ארטיק", "תפוח", "אבטיח", "ענבים", "תות", "אפרסק", "מנגו",
  "לימון", "תפוז", "אגס", "שזיף", "דובדבן", "אננס", "קיווי", "מלון",
  "חתול", "כלב", "ארנב", "פיל", "גירפה", "קוף", "פנדה", "זברה",
  "אריה", "נמר", "דב", "שועל", "צב", "דג", "ציפור", "פרפר",
  "פיצה", "המבורגר", "גלידה", "עוגה", "סוכריה", "שוקולד", "פופקורן", "בייגלה",
  "כוכב", "ירח", "שמש", "ענן", "קשת", "ברק", "שלג", "ים",
  "הר", "יער", "פרח", "עץ", "בלון", "כדור", "רכבת", "מטוס",
  "סירה", "אופניים", "כתר", "יהלום", "מפתח", "מגדל",
];

function generateRoomCode() {
  const word = ROOM_WORDS[Math.floor(Math.random() * ROOM_WORDS.length)];
  const digit = 2 + Math.floor(Math.random() * 8); // 2-9
  return `${word}${digit}`;
}

// נרמול קוד שהוקלד: מסיר רווחים ומקפים. קודים ישנים באנגלית -> אותיות גדולות,
// קודים בעברית נשארים כמו שהם.
function normalizeCode(raw) {
  const cleaned = String(raw || "").trim().replace(/[\s-]+/g, "");
  if (/^[A-Za-z0-9]+$/.test(cleaned)) return cleaned.toUpperCase();
  return cleaned;
}

const CONFETTI_COLORS = ["#f43f5e", "#22c55e", "#3b82f6", "#eab308", "#a855f7", "#06b6d4"];
const EMOTES = ["😄", "🔥", "😱", "🎯", "👏", "🤔"];

// רמות קושי של המחשב: כמה נקודות הוא דוגם וכמה "רעש" יש בחישוב שלו
const COMP_LEVELS = [
  { id: "easy", label: "קל 😊", samples: 60, noise: 30 },
  { id: "normal", label: "רגיל 🙂", samples: 600, noise: 10 },
  { id: "hard", label: "קשה 😈", samples: 4000, noise: 2 },
];

let audioCtx = null;
function beep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.15, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.25);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.25);
  } catch {
    // אין סאונד — לא נורא
  }
}

function alertMyTurn() {
  beep();
  try {
    if (navigator.vibrate) navigator.vibrate(120);
  } catch {
    // ignore
  }
}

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
  const [copiedCode, setCopiedCode] = useState(false);
  const [ripples, setRipples] = useState([]);
  const [now, setNow] = useState(Date.now());
  const [showEmote, setShowEmote] = useState(false);
  const boardRef = useRef(null);
  const autoJoinedRef = useRef(false);
  const prevTurnRef = useRef(null);
  const prevRoundRef = useRef(null);
  const roleRef = useRef(null); // "host" | "guest"

  // --- מצב יחיד נגד המחשב ---
  const [solo, setSolo] = useState(null);
  // solo: { phase, mySecret, compSecret, myGuesses, compGuesses, turn, winner, starter }
  const [soloWins, setSoloWins] = useState({ me: 0, comp: 0 });
  const [compLevel, setCompLevel] = useState("normal");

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
      const code = normalizeCode(roomParam);
      setJoinInput(code);
      handleJoinRoom(code);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  useEffect(() => {
    if (!roomId || !user) return;

    const roomRef = doc(db, "rooms", roomId);
    const unsubRoom = onSnapshot(roomRef, async (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      setRoom(data);
      roleRef.current = data.hostId === user.uid ? "host" : "guest";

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

  // סיבוב חדש (סיבוב חוזר מהצד השני): איפוס הנקודות המקומיות
  useEffect(() => {
    if (!room) return;
    const round = room.round || 1;
    if (prevRoundRef.current !== null && round !== prevRoundRef.current) {
      setMySecret(null);
      setOpponentSecret(null);
    }
    prevRoundRef.current = round;
  }, [room]);

  // נוכחות: heartbeat כל 10 שניות + שעון מקומי כל 3 שניות לבדיקת ניתוק
  useEffect(() => {
    if (!roomId || !user) return;
    const beat = () => {
      const field = roleRef.current === "guest" ? "guestSeenAt" : "hostSeenAt";
      updateDoc(doc(db, "rooms", roomId), { [field]: Date.now() }).catch(() => {});
    };
    beat();
    const beatTimer = setInterval(beat, 10000);
    const tickTimer = setInterval(() => setNow(Date.now()), 3000);
    return () => {
      clearInterval(beatTimer);
      clearInterval(tickTimer);
    };
  }, [roomId, user]);

  // התראת תור: צפצוף + רטט כשהתור עובר אליי
  useEffect(() => {
    if (!room || !user) return;
    const myTurnNow = room.status === "playing" && room.turn === user.uid;
    if (myTurnNow && prevTurnRef.current !== user.uid) alertMyTurn();
    prevTurnRef.current = room.status === "playing" ? room.turn : null;
  }, [room, user]);

  // בועת אימוג'י: מוצגת 4 שניות
  useEffect(() => {
    const emote = room?.lastEmote;
    if (!emote || !emote.at) return;
    const age = Date.now() - emote.at;
    if (age >= 4000) return;
    setShowEmote(true);
    const t = setTimeout(() => setShowEmote(false), 4000 - age);
    return () => clearTimeout(t);
  }, [room?.lastEmote]);

  // ניקוד ניחוש של היריב מול הנקודה הסודית שלי
  useEffect(() => {
    if (!roomId || !user || !room || !mySecret || room.status !== "playing") return;

    const pendingFromOpponent = guesses.find(
      (g) => g.by !== user.uid && g.score === null
    );
    if (!pendingFromOpponent) return;

    const hitThreshold = room.hitThreshold || DEFAULT_HIT_THRESHOLD;
    const result = evaluateGuess(
      mySecret,
      { x: pendingFromOpponent.x, y: pendingFromOpponent.y },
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
    // מחפשים קוד פנוי כדי לא לדרוס חדר קיים
    for (let attempt = 0; attempt < 25; attempt++) {
      const code = generateRoomCode();
      let exists = false;
      try {
        const snap = await getDoc(doc(db, "rooms", code));
        exists = snap.exists();
      } catch {
        // חדר לא קיים / אין הרשאת קריאה — ננסה ליצור; יצירה על חדר קיים תיכשל בחוקים
        exists = false;
      }
      if (exists) continue;
      try {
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
          starter: user.uid,
          round: 1,
          winner: null,
          lastEmote: null,
          hostSeenAt: Date.now(),
          guestSeenAt: null,
          createdAt: serverTimestamp(),
        });
        roleRef.current = "host";
        setRoomId(code);
        return;
      } catch {
        // הקוד תפוס כנראה — מנסים קוד אחר
        continue;
      }
    }
    setError("לא הצלחנו למצוא קוד חדר פנוי, נסה שוב");
  }

  async function handleJoinRoom(codeOverride) {
    const rawCode = typeof codeOverride === "string" ? codeOverride : joinInput;
    if (!user || !rawCode.trim()) return;
    setError("");
    const code = normalizeCode(rawCode);
    const roomRef = doc(db, "rooms", code);
    let snap;
    try {
      snap = await getDoc(roomRef);
    } catch {
      setError("החדר לא נמצא");
      return;
    }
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
        guestSeenAt: Date.now(),
      });
      roleRef.current = "guest";
    } else {
      roleRef.current = data.hostId === user.uid ? "host" : "guest";
    }
    setRoomId(code);
  }

  function handleLeaveRoom() {
    setRoomId("");
    setRoom(null);
    setGuesses([]);
    setMySecret(null);
    setOpponentSecret(null);
    setJoinInput("");
    setError("");
    prevTurnRef.current = null;
    prevRoundRef.current = null;
    roleRef.current = null;
    autoJoinedRef.current = true;
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("room");
      window.history.replaceState({}, "", url);
    } catch {
      // ignore
    }
  }

  function triggerRipple(x, y) {
    const id = Date.now() + Math.random();
    setRipples((prev) => [...prev, { id, x, y }]);
    setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 550);
  }

  function boardPoint(e) {
    const rect = boardRef.current.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  }

  async function handleBoardClick(e) {
    if (!boardRef.current) return;
    const { x, y } = boardPoint(e);
    if (solo) return handleSoloClick(x, y);
    if (!room || !user) return;

    const isHost = room.hostId === user.uid;
    const opponentReady = isHost ? room.guestReady : room.hostReady;

    // הצבת נקודה סודית — אפשר לשנות בלחיצה נוספת עד שהיריב מוכן
    if (room.status === "placing" || room.status === "waiting") {
      triggerRipple(x, y);
      setMySecret({ x, y });
      await setDoc(doc(db, "rooms", roomId, "secrets", user.uid), {
        x,
        y,
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, "rooms", roomId), {
        [isHost ? "hostReady" : "guestReady"]: true,
        ...(opponentReady
          ? { status: "playing", turn: room.starter || room.hostId }
          : {}),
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
    if (!roomId || !room || room.status !== "finished") return;
    const guessesSnap = await getDocs(collection(db, "rooms", roomId, "guesses"));
    for (const d of guessesSnap.docs) {
      await deleteDoc(d.ref);
    }
    setMySecret(null);
    setOpponentSecret(null);
    // המפסיד מתחיל את הסיבוב הבא — הוגן יותר
    const loser =
      room.winner === room.hostId ? room.guestId || room.hostId : room.hostId;
    await updateDoc(doc(db, "rooms", roomId), {
      hostReady: false,
      guestReady: false,
      status: "placing",
      winner: null,
      starter: loser,
      turn: loser,
      round: increment(1),
    });
  }

  async function handleEmote(emoji) {
    if (!roomId || !user) return;
    try {
      await updateDoc(doc(db, "rooms", roomId), {
        lastEmote: { by: user.uid, emoji, at: Date.now() },
      });
    } catch {
      // ignore
    }
  }

  function getInviteUrl() {
    return `${window.location.origin}/?room=${encodeURIComponent(roomId)}`;
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(getInviteUrl());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt("העתק את הקישור:", getInviteUrl());
    }
  }

  async function handleCopyCode() {
    try {
      await navigator.clipboard.writeText(roomId);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      prompt("העתק את קוד החדר:", roomId);
    }
  }

  function handleWhatsAppShare() {
    const text = `בוא לשחק איתי בול פגיעה! לחץ להצטרפות ישירה לחדר ${roomId}:\n${getInviteUrl()}`;
    window.open(
      `https://wa.me/?text=${encodeURIComponent(text)}`,
      "_blank",
      "noopener,noreferrer"
    );
  }

  // ---------- מצב יחיד נגד המחשב ----------
  function startSolo(starter = "me") {
    setError("");
    setSolo({
      phase: "placing",
      mySecret: null,
      compSecret: { x: 0.05 + Math.random() * 0.9, y: 0.05 + Math.random() * 0.9 },
      myGuesses: [],
      compGuesses: [],
      turn: starter,
      starter,
      winner: null,
      compLevel,
    });
  }

  function handleSoloClick(x, y) {
    if (!solo) return;
    if (solo.phase === "placing") {
      triggerRipple(x, y);
      const next = { ...solo, mySecret: { x, y }, phase: "playing" };
      setSolo(next);
      if (next.turn === "me") alertMyTurn();
      return;
    }
    if (solo.phase !== "playing" || solo.turn !== "me") return;
    triggerRipple(x, y);
    const result = evaluateGuess(solo.compSecret, { x, y }, difficulty);
    const guess = { id: `me-${Date.now()}`, x, y, ...result };
    const myGuesses = [...solo.myGuesses, guess];
    if (result.isBullseye) {
      setSoloWins((w) => ({ ...w, me: w.me + 1 }));
      setSolo({ ...solo, myGuesses, phase: "finished", winner: "me" });
    } else {
      setSolo({ ...solo, myGuesses, turn: "comp" });
    }
  }

  // תור המחשב: דוגם נקודות מועמדות ובוחר את זו שהכי מתאימה לציונים שקיבל
  useEffect(() => {
    if (!solo || solo.phase !== "playing" || solo.turn !== "comp" || !solo.mySecret) return;
    const t = setTimeout(() => {
      const lvl = COMP_LEVELS.find((l) => l.id === solo.compLevel) || COMP_LEVELS[1];
      let best = null;
      let bestErr = Infinity;
      for (let i = 0; i < lvl.samples; i++) {
        const cand = { x: Math.random(), y: Math.random() };
        let err = Math.random() * lvl.noise; // רעש לפי רמת הקושי
        for (const g of solo.compGuesses) {
          const predicted = evaluateGuess(cand, { x: g.x, y: g.y }, difficulty).score;
          err += Math.abs(predicted - g.score);
        }
        if (err < bestErr) {
          bestErr = err;
          best = cand;
        }
      }
      const result = evaluateGuess(solo.mySecret, best, difficulty);
      const guess = { id: `comp-${Date.now()}`, x: best.x, y: best.y, ...result };
      const compGuesses = [...solo.compGuesses, guess];
      if (result.isBullseye) {
        setSoloWins((w) => ({ ...w, comp: w.comp + 1 }));
        setSolo((s) => (s ? { ...s, compGuesses, phase: "finished", winner: "comp" } : s));
      } else {
        setSolo((s) => (s ? { ...s, compGuesses, turn: "me" } : s));
        alertMyTurn();
      }
    }, 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solo?.phase, solo?.turn, solo?.compGuesses?.length]);

  function renderGuessDots(list, className, showLatest) {
    return list.map((g, i) => (
      <div
        key={g.id}
        className={`dot guess ${className}${showLatest && i === list.length - 1 ? " latest" : ""}`}
        style={{
          left: `${g.x * 100}%`,
          top: `${g.y * 100}%`,
          background: g.color || "#64748b",
        }}
      >
        {g.score !== null && g.score !== undefined ? g.score : "..."}
        <span className="guess-num">{i + 1}</span>
      </div>
    ));
  }

  function renderRipples() {
    return ripples.map((r) => (
      <span
        key={r.id}
        className="ripple"
        style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%` }}
      />
    ));
  }

  function renderConfetti() {
    return (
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
    );
  }

  // ---------- מסך משחק יחיד ----------
  if (solo) {
    const diffObj =
      DIFFICULTY_LEVELS.find((l) => l.threshold === difficulty) || DIFFICULTY_LEVELS[1];
    const bestScore = solo.myGuesses.length
      ? Math.max(...solo.myGuesses.map((g) => g.score))
      : null;
    const lastMy = solo.myGuesses[solo.myGuesses.length - 1];
    let statusText = "";
    if (solo.phase === "placing") statusText = "לחץ על הלוח כדי להציב את הנקודה הסודית שלך";
    else if (solo.phase === "playing")
      statusText = solo.turn === "me" ? "התור שלך! לחץ על הלוח לנחש" : "המחשב חושב... 🤖";
    else
      statusText =
        solo.winner === "me"
          ? `בול! ניצחת את המחשב ב-${solo.myGuesses.length} ניחושים!`
          : `המחשב פגע בול ב-${solo.compGuesses.length} ניחושים!`;
    const myTurn = solo.phase === "playing" && solo.turn === "me";

    return (
      <div className="app">
        {solo.phase === "finished" && solo.winner === "me" && renderConfetti()}
        <div className="top-bar">
          <div className="room-badge">
            🤖 נגד המחשב · {(COMP_LEVELS.find((l) => l.id === solo.compLevel) || COMP_LEVELS[1]).label}
          </div>
          <div className="score-badge">
            אתה: {soloWins.me} | מחשב: {soloWins.comp}
          </div>
          <div className="meta-badge">רמה: {diffObj.label}</div>
        </div>

        <p className={`status${myTurn ? " my-turn" : ""}`}>{statusText}</p>

        {(solo.phase === "playing" || solo.phase === "finished") && (
          <div className="guess-counter">
            הניחושים שלך: {solo.myGuesses.length}
            {bestScore !== null && <span> · הכי קרוב: {bestScore}</span>}
            <span> · ניחושי מחשב: {solo.compGuesses.length}</span>
          </div>
        )}

        <div className="board-wrap">
          <div className="board" ref={boardRef} onClick={handleBoardClick}>
            {renderRipples()}
            {renderGuessDots(solo.myGuesses, "", true)}
            {renderGuessDots(solo.compGuesses, "opponent-guess", true)}
            {solo.mySecret && solo.phase !== "playing" && (
              <div
                className="dot secret"
                style={{
                  left: `${solo.mySecret.x * 100}%`,
                  top: `${solo.mySecret.y * 100}%`,
                }}
              />
            )}
            {solo.phase === "finished" && (
              <div
                className="dot opponent-secret"
                style={{
                  left: `${solo.compSecret.x * 100}%`,
                  top: `${solo.compSecret.y * 100}%`,
                }}
              />
            )}
          </div>
        </div>

        {lastMy && solo.phase === "playing" && (
          <div className="last-feedback" style={{ color: lastMy.color }}>
            {lastMy.label} ({lastMy.score})
          </div>
        )}

        {solo.phase === "finished" && (
          <div className="finished-area">
            <div className="legend">
              <span>● ניחוש שלך</span>
              <span className="legend-opp">◌ ניחוש מחשב (מסגרת מקווקוות)</span>
            </div>
            <button onClick={() => startSolo(solo.winner === "me" ? "comp" : "me")}>
              סיבוב חוזר
            </button>
          </div>
        )}

        <button type="button" className="leave-btn" onClick={() => setSolo(null)}>
          יציאה
        </button>
      </div>
    );
  }

  // ---------- לובי ----------
  if (!roomId || !room) {
    return (
      <div className="app">
        <h1>🎯 בול פגיעה</h1>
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
          <p className="hint">קוד החדר יהיה מילה בעברית + ספרה, למשל: בננה3 🍌</p>

          <input
            placeholder="קוד חדר (למשל בננה3)"
            value={joinInput}
            onChange={(e) => setJoinInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && joinInput.trim()) {
                handleJoinRoom();
              }
            }}
            maxLength={12}
          />
          <button className="secondary" onClick={() => handleJoinRoom()}>
            הצטרף לחדר
          </button>

          <div className="difficulty-group">
            <span className="difficulty-label">רמת המחשב:</span>
            <div className="difficulty-buttons">
              {COMP_LEVELS.map((lvl) => (
                <button
                  key={lvl.id}
                  type="button"
                  className={compLevel === lvl.id ? "diff-btn active" : "diff-btn"}
                  onClick={() => setCompLevel(lvl.id)}
                >
                  {lvl.label}
                </button>
              ))}
            </div>
          </div>
          <button type="button" className="solo-btn" onClick={() => startSolo("me")}>
            🤖 שחק נגד המחשב
          </button>

          <details className="howto">
            <summary>איך משחקים?</summary>
            <ol>
              <li>כל שחקן מציב נקודה סודית על הלוח (אפשר לשנות עד שהיריב מוכן).</li>
              <li>בתורות מנחשים איפה הנקודה של היריב בלחיצה על הלוח.</li>
              <li>כל ניחוש מקבל ציון קרבה 0–100: ככל שגבוה יותר, קרוב יותר. כחול = קר, אדום = חם 🔥</li>
              <li>מי שפוגע בול ראשון מנצח את הסיבוב. המפסיד מתחיל את הסיבוב הבא.</li>
            </ol>
          </details>

          {error && <p className="error">{error}</p>}
        </div>
      </div>
    );
  }

  // ---------- מסך משחק מרובה משתתפים ----------
  const isHost = room.hostId === user.uid;
  const myReady = isHost ? room.hostReady : room.guestReady;
  const myGuesses = guesses.filter((g) => g.by === user.uid);
  const opponentGuesses = guesses.filter((g) => g.by !== user.uid);
  const lastMyGuess = myGuesses[myGuesses.length - 1];
  const bestScore = myGuesses.some((g) => g.score !== null)
    ? Math.max(...myGuesses.filter((g) => g.score !== null).map((g) => g.score))
    : null;

  const myWins = isHost ? room.hostWins || 0 : room.guestWins || 0;
  const oppWins = isHost ? room.guestWins || 0 : room.hostWins || 0;

  const winnerGuessesCount =
    room.status === "finished"
      ? guesses.filter((g) => g.by === room.winner).length
      : 0;

  const diffObj =
    DIFFICULTY_LEVELS.find((l) => l.threshold === room.hitThreshold) ||
    DIFFICULTY_LEVELS[1];

  const opponentSeenAt = isHost ? room.guestSeenAt : room.hostSeenAt;
  const opponentOffline =
    room.guestId &&
    opponentSeenAt &&
    now - opponentSeenAt > 35000 &&
    room.status !== "finished";

  let statusText = "";
  if (room.status === "waiting") {
    statusText = myReady
      ? "הנקודה שלך נשמרה — ממתינים לחבר שיצטרף... (אפשר לשנות נקודה בלחיצה נוספת)"
      : "בחר נקודה סודית על הלוח ושלח לחבר קישור או קוד";
  } else if (room.status === "placing") {
    statusText = myReady
      ? "ממתינים שהיריב יציב את הנקודה שלו... (אפשר לשנות נקודה בלחיצה נוספת)"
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
  const myTurn = room.status === "playing" && room.turn === user.uid;
  const emote = room.lastEmote;

  return (
    <div className="app">
      {showConfetti && renderConfetti()}

      <div className="top-bar">
        <button
          type="button"
          className="room-badge room-code-btn"
          onClick={handleCopyCode}
          title="לחץ להעתקת קוד החדר"
        >
          {copiedCode ? "הקוד הועתק! ✓" : `חדר: ${roomId} 📋`}
        </button>
        <div className="score-badge">
          אתה: {myWins} | יריב: {oppWins}
        </div>
        <div className="meta-badge">סיבוב {room.round || 1}</div>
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

      {opponentOffline && (
        <div className="offline-banner">
          ⚠️ נראה שהיריב התנתק או סגר את הלשונית. אם הוא יחזור, המשחק ימשיך מאותו מקום.
        </div>
      )}

      <p className={`status${myTurn ? " my-turn" : ""}`}>{statusText}</p>

      {(room.status === "playing" || room.status === "finished") && (
        <div className="guess-counter">
          הניחושים שלך: {myGuesses.length}
          {bestScore !== null && <span> · הכי קרוב: {bestScore}</span>}
          {room.status === "finished" && (
            <span> · ניחושי יריב: {opponentGuesses.length}</span>
          )}
        </div>
      )}

      <div className="board-wrap">
        {showEmote && emote && (
          <div
            className={`emote-bubble ${emote.by === user.uid ? "emote-mine" : "emote-theirs"}`}
          >
            {emote.emoji}
          </div>
        )}
        <div className="board" ref={boardRef} onClick={handleBoardClick}>
          {renderRipples()}

          {renderGuessDots(myGuesses, "", true)}

          {room.status === "finished" &&
            renderGuessDots(opponentGuesses, "opponent-guess", false)}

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
      </div>

      <div className="emote-row">
        {EMOTES.map((emoji) => (
          <button
            key={emoji}
            type="button"
            className="emote-btn"
            onClick={() => handleEmote(emoji)}
            aria-label={`שלח ${emoji}`}
          >
            {emoji}
          </button>
        ))}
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

      <button type="button" className="leave-btn" onClick={handleLeaveRoom}>
        עזוב חדר
      </button>
    </div>
  );
}
