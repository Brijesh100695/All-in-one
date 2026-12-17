import React, { useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, Loader2, Maximize2, ShieldCheck } from 'lucide-react';
import { api } from '../api';

type CameraState = 'OFF' | 'CONNECTING' | 'ON' | 'DISCONNECTED';

function waitForIceGathering(peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let finished = false;
    const done = () => { if (finished) return; finished = true; peer.removeEventListener('icegatheringstatechange', check); resolve(); };
    const check = () => { if (peer.iceGatheringState === 'complete') done(); };
    peer.addEventListener('icegatheringstatechange', check);
    window.setTimeout(done, 5000);
  });
}

function rtcDescription(type: RTCSdpType, sdp: string): RTCSessionDescriptionInit { return { type, sdp }; }
function deviceType(): 'MOBILE' | 'TABLET' | 'DESKTOP' | 'UNKNOWN' {
  const ua = navigator.userAgent || '';
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(ua)) return 'TABLET';
  if (/Mobi|Android|iPhone|iPod/i.test(ua)) return 'MOBILE';
  return ua ? 'DESKTOP' : 'UNKNOWN';
}

export function BoardLiveCamera({ portal, attemptId, enabled, onStatus }: { portal: string; attemptId: string; enabled: boolean; onStatus?: (status: CameraState) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const peer = useRef<RTCPeerConnection | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const sessionId = useRef<string | null>(null);
  const pollTimer = useRef<number | null>(null);
  const reconnectTimer = useRef<number | null>(null);
  const stopped = useRef(false);
  const connecting = useRef(false);
  const [consentGiven, setConsentGiven] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [state, setState] = useState<CameraState>(enabled ? 'CONNECTING' : 'OFF');
  const [message, setMessage] = useState('');

  const setCameraState = (next: CameraState) => { setState(next); onStatus?.(next); };
  const cleanup = async (notify = true) => {
    stopped.current = true;
    if (pollTimer.current) window.clearTimeout(pollTimer.current);
    if (reconnectTimer.current) window.clearTimeout(reconnectTimer.current);
    const id = sessionId.current;
    sessionId.current = null;
    peer.current?.close(); peer.current = null;
    stream.current?.getTracks().forEach((track) => track.stop()); stream.current = null;
    if (video.current) video.current.srcObject = null;
    if (notify && id) { try { await api.closeBoardCameraSession(portal, attemptId, id); } catch { /* session expiry is harmless during cleanup */ } }
  };

  const connect = async () => {
    if (!enabled || !consentGiven || stopped.current || connecting.current) return;
    connecting.current = true;
    setCameraState('CONNECTING'); setMessage('Requesting camera permission…');
    try {
      const config = await api.getBoardCameraConfig(portal, attemptId);
      if (!config.enabled) { setCameraState('OFF'); setMessage('Camera monitoring is not enabled for this examination.'); return; }
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 15, max: 24 } }, audio: false });
      if (stopped.current) { media.getTracks().forEach((track) => track.stop()); return; }
      stream.current = media;
      media.getVideoTracks().forEach((track) => { track.onended = () => { if (!stopped.current) { setCameraState('DISCONNECTED'); setMessage('Camera stream ended. Reconnecting when the browser permits…'); if (!reconnectTimer.current) reconnectTimer.current = window.setTimeout(() => { reconnectTimer.current = null; void cleanup(false).then(() => { stopped.current = false; void connect(); }); }, 3000); } }; });
      if (video.current) { video.current.srcObject = media; video.current.muted = true; await video.current.play().catch(() => undefined); }
      const connection = new RTCPeerConnection({ iceServers: config.iceServers || [{ urls: 'stun:stun.l.google.com:19302' }] });
      peer.current = connection;
      media.getTracks().forEach((track) => connection.addTrack(track, media));
      connection.onconnectionstatechange = () => {
        if (connection.connectionState === 'connected') { setCameraState('ON'); setMessage('Live camera connected. No audio is used or recorded.'); if (sessionId.current) void api.updateBoardCameraSession(portal, attemptId, sessionId.current, 'CONNECTED').catch(() => undefined); }
        if (['failed', 'disconnected', 'closed'].includes(connection.connectionState)) {
          setCameraState('DISCONNECTED'); setMessage('Camera connection interrupted. Reconnecting…'); if (sessionId.current) void api.updateBoardCameraSession(portal, attemptId, sessionId.current, 'DISCONNECTED').catch(() => undefined);
          if (!stopped.current && !reconnectTimer.current) reconnectTimer.current = window.setTimeout(() => { reconnectTimer.current = null; void cleanup(false).then(() => { stopped.current = false; void connect(); }); }, 3000);
        }
      };
      const offer = await connection.createOffer({ offerToReceiveVideo: false, offerToReceiveAudio: false });
      await connection.setLocalDescription(offer); await waitForIceGathering(connection);
      const created = await api.createBoardCameraSession(portal, attemptId, connection.localDescription?.sdp || offer.sdp || '', deviceType());
      sessionId.current = created.sessionId;
      const poll = async () => {
        if (stopped.current || !sessionId.current) return;
        try {
          const current = await api.getBoardCameraSession(portal, attemptId, sessionId.current);
          if (current.answer && connection.signalingState !== 'stable') {
            try { await connection.setRemoteDescription(rtcDescription('answer', current.answer)); }
            catch (sdpError: any) {
              setCameraState('DISCONNECTED'); setMessage(`Camera answer was invalid: ${sdpError?.message || 'SDP parse failed'}. Creating a fresh secure session…`);
              await cleanup(); stopped.current = false;
              reconnectTimer.current = window.setTimeout(() => { reconnectTimer.current = null; void connect(); }, 1000);
              return;
            }
          }
          if (!stopped.current && current.status !== 'CLOSED') pollTimer.current = window.setTimeout(poll, 2000);
        } catch (error: any) {
          if (!stopped.current) {
            if (/ended|authorised examination session has ended|not found/i.test(String(error?.message || ''))) { await cleanup(); setCameraState('OFF'); setMessage('Examination ended; camera has been released.'); }
            else { setCameraState('DISCONNECTED'); setMessage(error.message || 'Camera signalling disconnected. Reconnecting…'); pollTimer.current = window.setTimeout(connect, 3000); }
          }
        }
      };
      pollTimer.current = window.setTimeout(poll, 300);
      setMessage('Camera connected to the secure examination session.');
    } catch (error: any) {
      if (stopped.current) return;
      setCameraState('DISCONNECTED');
      const denied = error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError';
      setMessage(denied ? 'Camera permission was denied. You can continue the exam, but the administrator will see Camera OFF.' : (error.message || 'Camera could not be connected.'));
    } finally { connecting.current = false; }
  };

  useEffect(() => {
    stopped.current = false;
    if (enabled && consentGiven) { void connect(); } else if (!enabled) { setCameraState('OFF'); void cleanup(false); }
    return () => { void cleanup(); };
  }, [enabled, consentGiven, attemptId, portal]);

  useEffect(() => {
    if (!enabled || !sessionId.current) return;
    const heartbeat = window.setInterval(() => { if (sessionId.current) void api.updateBoardCameraSession(portal, attemptId, sessionId.current, state === 'ON' ? 'CONNECTED' : 'DISCONNECTED').catch(() => undefined); }, 5000);
    return () => window.clearInterval(heartbeat);
  }, [enabled, attemptId, portal, state]);

  useEffect(() => {
    const recover = () => {
      if (document.visibilityState === 'visible' && enabled && consentGiven && state !== 'ON') { stopped.current = false; void connect(); }
      else if (document.visibilityState !== 'visible' && sessionId.current) void api.updateBoardCameraSession(portal, attemptId, sessionId.current, 'DISCONNECTED').catch(() => undefined);
    };
    document.addEventListener('visibilitychange', recover);
    window.addEventListener('orientationchange', recover);
    return () => { document.removeEventListener('visibilitychange', recover); window.removeEventListener('orientationchange', recover); };
  }, [enabled, consentGiven, state, attemptId, portal]);

  const fullscreen = () => { if (video.current?.requestFullscreen) void video.current.requestFullscreen(); };
  const icon = state === 'ON' ? <Camera size={15}/> : state === 'CONNECTING' ? <Loader2 className="animate-spin" size={15}/> : <CameraOff size={15}/>;
  if (enabled && !consentGiven) return <div className="rounded-lg border border-amber-200 bg-amber-50 p-3" aria-label="Live camera consent"><p className="text-xs font-bold text-amber-900">Live camera monitoring is required for this UP Board examination.</p><p className="mt-1 text-[11px] text-amber-800">Your camera is used only during this authorised session. No microphone, recording, screenshots, downloads or storage are used. Student/guardian consent is required.</p><button type="button" onClick={() => setConsentGiven(true)} className="mt-2 w-full rounded bg-emerald-600 px-3 py-2 text-xs font-bold text-white">Agree &amp; enable camera</button></div>;
  return <div className="rounded-lg border border-emerald-100 bg-emerald-50/95 p-2.5" aria-label="Live camera monitoring">
    <div className="mb-1 flex items-center justify-between"><span className="text-xs font-bold text-emerald-950">Live camera</span><button type="button" onClick={() => setCollapsed((value) => !value)} className="rounded px-1 text-xs font-bold text-emerald-900">{collapsed ? 'Expand' : 'Collapse'}</button></div>
    {!collapsed && <><div className="relative overflow-hidden rounded-md bg-slate-900">
      <video ref={video} className="aspect-video w-full object-cover" playsInline muted />
      <span className={`absolute left-2 top-2 flex items-center gap-1 rounded-full px-2 py-1 text-xs font-bold text-white ${state === 'ON' ? 'bg-emerald-600' : state === 'CONNECTING' ? 'bg-amber-600' : 'bg-red-600'}`}>{icon}{state === 'ON' ? 'Camera ON' : state === 'CONNECTING' ? 'Connecting' : state === 'DISCONNECTED' ? 'Disconnected' : 'Camera OFF'}</span>
      {state === 'ON' && <button type="button" onClick={fullscreen} className="absolute right-2 top-2 rounded bg-slate-900/70 p-1.5 text-white" title="Full screen preview"><Maximize2 size={15}/></button>}
    </div>
    <p className="mt-2 flex items-center gap-1 text-xs font-semibold text-emerald-900"><ShieldCheck size={14}/> Live monitoring only · no audio, recording, screenshots or storage</p>
    </>}{state === 'DISCONNECTED' && <button type="button" onClick={() => { void cleanup().then(() => { stopped.current = false; void connect(); }); }} className="mt-2 w-full rounded border border-amber-300 bg-white px-2 py-1.5 text-xs font-bold text-amber-800">Reconnect camera</button>}{message && <p className="mt-1 text-[11px] text-slate-600">{message}</p>}
  </div>;
}
