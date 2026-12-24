# בול פגיעה — אונליין (React + Vite + Firebase)

## משתני סביבה ב-Vercel
יש להוסיף ב-`Settings → Environment Variables`:
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`

## חוקי Firestore
וודא שהתוכן של `firestore.rules` מפורסם (Publish) בלשונית **Rules** ב-Firestore (כולל `allow update: if isPlayer(roomId);` בתוך `guesses`).
