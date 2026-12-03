import { createRoot } from 'react-dom/client';
import TripRequest from '../src/pages/TripRequest.jsx';
import BookingPanel from '../src/components/BookingPanel.jsx';
const which = location.hash.slice(1) || 'trip';
createRoot(document.getElementById('root')).render(which === 'home' ? <div className="wrap" style={{ paddingTop: 40 }}><BookingPanel /></div> : <TripRequest />);
