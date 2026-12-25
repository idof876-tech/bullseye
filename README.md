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

## ⚠️ חשוב: לפרסם מחדש את חוקי Firestore
נוספה הרשאת מחיקה לניחושים (`allow delete: if isPlayer(roomId);` בתוך `guesses`),
שבלעדיה **הסיבוב החוזר לא יעבוד**. יש להעתיק את התוכן המעודכן של `firestore.rules`
ללשונית **Rules** ב-Firebase Console וללחוץ **Publish**.

## מה חדש בגרסה המשודרגת
- קודי חדר בעברית: מילה + ספרה (למשל בננה3, ארטיק2, תפוח5), עם בדיקה שהקוד פנוי.
- תיקון באג סיבוב חוזר (הרשאת delete בחוקים).
- המפסיד מתחיל את הסיבוב הבא + מספר סיבוב.
- אפשר לשנות נקודה סודית עד שהיריב מוכן.
- צפצוף ורטט כשהתור שלך + חיווי פועם.
- חיווי אם היריב התנתק.
- מספרי ניחושים, הדגשת הניחוש האחרון, והציון הכי קרוב.
- אימוג'ים מהירים ליריב.
- מצב יחיד נגד המחשב 🤖.
- כפתור עזיבת חדר והוראות משחק בלובי.
