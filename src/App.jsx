import React, { useState, useEffect } from 'react';
// [ALL / MEMBER 3] Main container connecting Physics -> Router -> Map/HUD

export default function App() {
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [hudMode, setHudMode] = useState(false);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return (
    <div style={{ padding: '16px', maxWidth: '720px', margin: '0 auto' }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <h1 style={{ fontSize: '1.25rem', margin: 0 }}>VanRakshak Edge</h1>
        <span style={{
          padding: '4px 10px',
          borderRadius: '999px',
          fontSize: '0.75rem',
          fontWeight: 'bold',
          background: isOnline ? '#1e293b' : '#16a34a',
          color: '#fff'
        }}>
          {isOnline ? 'ONLINE (SYNC READY)' : 'OFFLINE EDGE MODE ACTIVE'}
        </span>
      </header>

      <p style={{ color: '#94a3b8', fontSize: '0.9rem' }}>
        Starter scaffold ready. Wire up <code>nilgiriGrid.js</code>, <code>firePhysics.js</code>, <code>safeRouter.js</code>, and the HUD components here.
      </p>
    </div>
  );
}
