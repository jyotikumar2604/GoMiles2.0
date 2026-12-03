import { createRoot } from 'react-dom/client';
import Dashboard from '../src/pages/Dashboard.jsx';
import OwnerLogin from '../src/pages/OwnerLogin.jsx';
import BookingStatus from '../src/pages/BookingStatus.jsx';
const C = { owner: Dashboard, login: OwnerLogin, status: BookingStatus }[location.hash.slice(1)] || BookingStatus;
createRoot(document.getElementById('root')).render(<C />);
