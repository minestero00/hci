export {initializeApp} from 'firebase/app';
export {getAuth,signInAnonymously,onAuthStateChanged,GoogleAuthProvider,signInWithPopup,signOut} from 'firebase/auth';
export {getFirestore,doc,setDoc,getDoc,getDocFromServer,collection,getDocs,getDocsFromServer,serverTimestamp,query,where,runTransaction,writeBatch} from 'firebase/firestore';
