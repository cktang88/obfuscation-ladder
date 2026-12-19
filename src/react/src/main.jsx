import { createRoot } from 'react-dom/client';
import App from './entry.js'; // written by build.mjs: re-exports App.jsx (levels 3-6) or AppHardened.jsx (level 7)

createRoot(document.getElementById('root')).render(<App />);
