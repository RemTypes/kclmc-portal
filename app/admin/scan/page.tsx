'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import Link from 'next/link';

export default function ScanPage() {
  const [code, setCode] = useState('');
  const [resultType, setResultType] = useState<'order' | 'membership' | null>(null);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Camera scanner state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanIntervalRef = useRef<number | null>(null);
  const detectorRef = useRef<any>(null);

  const stopCamera = useCallback(() => {
    if (scanIntervalRef.current !== null) {
      window.clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const lookup = useCallback(async (overrideCode?: string) => {
    const trimmed = (overrideCode !== undefined ? overrideCode : code).trim();
    if (!trimmed) return;
    setLoading(true);
    setError('');
    setData(null);
    setResultType(null);

    try {
      let lookupCode = trimmed;
      // Handle scanned URLs like https://.../api/verify/K1234567
      if (lookupCode.includes('/verify/')) {
        const parts = lookupCode.split('/verify/');
        lookupCode = parts[parts.length - 1].replace(/\/+$/, '');
      }

      const isStudentIdOrMembership =
        lookupCode.toUpperCase().startsWith('KCLMC-') ||
        /^K\d{7,8}$/i.test(lookupCode) ||
        lookupCode.length > 15;

      if (isStudentIdOrMembership) {
        const res = await fetch(`/api/verify/${encodeURIComponent(lookupCode)}`);
        const json = await res.json();
        if (res.ok && json.member) {
          setData(json);
          setResultType('membership');
        } else {
          setError(json.error || 'Membership not found in KCLSU database');
        }
      } else {
        // Assume it's a merch order pass
        const res = await fetch(`/api/orders?code=${encodeURIComponent(lookupCode)}`);
        const json = await res.json();
        if (res.ok && json && !json.error) {
          setData(json);
          setResultType('order');
        } else {
          // If not found as order, try membership verification as fallback
          const verifyRes = await fetch(`/api/verify/${encodeURIComponent(lookupCode)}`);
          const verifyJson = await verifyRes.json();
          if (verifyRes.ok && verifyJson.member) {
            setData(verifyJson);
            setResultType('membership');
          } else {
            setError('Code not recognized as order pass or KCL membership ID');
          }
        }
      }
    } catch {
      setError('Network error verifying code');
    } finally {
      setLoading(false);
    }
  }, [code]);

  const startCamera = async () => {
    setCameraError('');
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraError('Camera access is not supported in this browser. Please enter the code manually below.');
      return;
    }

    const BarcodeDetectorCtor = (window as any).BarcodeDetector;
    if (typeof BarcodeDetectorCtor !== 'function') {
      setCameraError('In-browser BarcodeDetector is not supported on this device/browser. Please use a hardware scanner or enter the code manually below.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      detectorRef.current = new BarcodeDetectorCtor({
        formats: ['qr_code', 'code_128'],
      });
      setCameraActive(true);

      // Attach stream after render
      window.setTimeout(() => {
        if (videoRef.current && streamRef.current) {
          videoRef.current.srcObject = streamRef.current;
          videoRef.current.play().catch(() => {});
        }
      }, 50);

      let scanning = false;
      scanIntervalRef.current = window.setInterval(async () => {
        if (scanning || !videoRef.current || !detectorRef.current) return;
        if (videoRef.current.readyState < 2) return;
        scanning = true;
        try {
          const barcodes = await detectorRef.current.detect(videoRef.current);
          if (Array.isArray(barcodes) && barcodes.length > 0) {
            const rawValue = String(barcodes[0]?.rawValue || '').trim();
            if (rawValue) {
              stopCamera();
              setCode(rawValue);
              await lookup(rawValue);
            }
          }
        } catch {
          // Ignore single-frame detection errors
        } finally {
          scanning = false;
        }
      }, 300);
    } catch (err: any) {
      stopCamera();
      setCameraError(
        err?.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access or enter the code manually below.'
          : 'Could not start camera scanner. Please enter the code manually below.'
      );
    }
  };

  const markCollected = async () => {
    if (!data || resultType !== 'order') return;
    try {
      const res = await fetch('/api/orders', {
        method: 'PUT',
        body: JSON.stringify({ code: data.orderCode, status: 'COLLECTED' }),
        headers: { 'Content-Type': 'application/json' },
      });
      if (res.ok) {
        setData({ ...data, status: 'COLLECTED' });
      }
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="min-h-screen bg-[#041F1E] text-slate-100 p-6 md:p-10 font-sans flex flex-col items-center justify-center relative overflow-hidden topo-pattern">
      <div className="w-full max-w-md relative z-10">
        <div className="flex justify-between items-center mb-6 border-b border-[#084746] pb-3">
          <div>
            <span className="text-[10px] font-mono uppercase tracking-wider text-[#FFBD59]">At The Wall</span>
            <h1 className="text-2xl font-black font-heading uppercase text-white tracking-wide">
              Pass &amp; ID Scanner
            </h1>
          </div>
          <Link href="/admin" className="text-xs font-mono text-zinc-400 hover:text-[#FFBD59] transition-colors">
            ← Dashboard
          </Link>
        </div>

        {!data ? (
          <div className="w-full aspect-square bg-[#052322] border-2 border-[#084746] rounded-3xl mb-4 flex items-center justify-center relative overflow-hidden shadow-2xl">
            {cameraActive ? (
              <>
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className="absolute inset-0 w-full h-full object-cover"
                />
                <div className="absolute inset-0 border-2 border-[#FFBD59]/60 m-8 rounded-2xl pointer-events-none"></div>
                <div className="absolute w-full h-1 bg-[#FFBD59] shadow-[0_0_20px_#FFBD59] animate-[scan_2s_ease-in-out_infinite] pointer-events-none"></div>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="absolute bottom-4 z-10 bg-[#041F1E]/90 hover:bg-[#084746] text-[#FFBD59] border border-[#FFBD59]/50 px-4 py-2 rounded-xl text-xs font-mono font-bold uppercase tracking-wider transition-colors"
                >
                  Stop Camera
                </button>
              </>
            ) : (
              <>
                <div className="absolute inset-0 border-2 border-[#FFBD59]/30 m-8 rounded-2xl opacity-40"></div>
                <div className="absolute w-full h-1 bg-[#FFBD59] shadow-[0_0_20px_#FFBD59] animate-[scan_2s_ease-in-out_infinite]"></div>
                <div className="text-center z-10 bg-[#041F1E]/90 px-5 py-4 rounded-2xl border border-[#084746] space-y-2">
                  <span className="text-2xl block">📷</span>
                  <p className="text-xs text-white font-heading font-bold uppercase tracking-wider">Awaiting Input</p>
                  <p className="text-[11px] text-zinc-400 font-mono">Scan QR or enter pass code below</p>
                  <button
                    type="button"
                    onClick={startCamera}
                    className="mt-1 bg-[#FFBD59] hover:bg-[#FFE0A3] text-[#052322] px-4 py-2 rounded-xl text-xs font-heading font-black uppercase tracking-wider transition-colors shadow-md"
                  >
                    Enable Camera Scanner
                  </button>
                </div>
              </>
            )}
          </div>
        ) : resultType === 'membership' ? (
          /* Membership verification card */
          <div className="w-full bg-[#052322] rounded-3xl mb-6 overflow-hidden border-2 border-[#084746] shadow-2xl">
            <div className={`p-4 text-center font-heading font-black text-sm uppercase tracking-wider ${
              data.valid ? 'bg-emerald-700 text-white' : 'bg-red-700 text-white'
            }`}>
              {data.valid ? '✔ ACTIVE KCLMC MEMBER' : '✖ EXPIRED / INVALID MEMBERSHIP'}
            </div>
            <div className="p-6 space-y-4">
              <div>
                <span className="text-[10px] uppercase font-mono text-zinc-400">Climber Name</span>
                <h2 className="text-2xl font-bold text-white font-heading tracking-wide">{data.member.name}</h2>
              </div>

              <div className="grid grid-cols-2 gap-4 text-xs font-mono">
                <div className="bg-[#084746]/40 p-2.5 rounded-xl border border-[#0D5F5E]">
                  <span className="text-[10px] uppercase text-zinc-400 block mb-0.5">Membership No</span>
                  <p className="font-bold text-[#FFBD59]">{data.member.membership_number}</p>
                </div>
                <div className="bg-[#084746]/40 p-2.5 rounded-xl border border-[#0D5F5E]">
                  <span className="text-[10px] uppercase text-zinc-400 block mb-0.5">Tier</span>
                  <p className="font-bold uppercase text-emerald-400">{data.member.tier}</p>
                </div>
                <div className="bg-[#084746]/40 p-2.5 rounded-xl border border-[#0D5F5E]">
                  <span className="text-[10px] uppercase text-zinc-400 block mb-0.5">Student ID</span>
                  <p className="text-zinc-200">{data.member.student_id || 'N/A'}</p>
                </div>
                <div className="bg-[#084746]/40 p-2.5 rounded-xl border border-[#0D5F5E]">
                  <span className="text-[10px] uppercase text-zinc-400 block mb-0.5">Valid Until</span>
                  <p className="text-zinc-200">{data.member.expires}</p>
                </div>
              </div>

              <button
                onClick={() => { setData(null); setCode(''); }}
                className="w-full mt-4 bg-[#084746] hover:bg-[#0D5F5E] text-white py-3 rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-colors"
              >
                Scan Another Code
              </button>
            </div>
          </div>
        ) : (
          /* Merch order verification card */
          <div className="w-full bg-[#052322] rounded-3xl mb-6 overflow-hidden border-2 border-[#084746] shadow-2xl">
            <div className={`p-4 text-center font-heading font-black text-sm uppercase tracking-wider ${
              data.status === 'COLLECTED' ? 'bg-[#084746] text-[#FFBD59]' :
              data.status === 'PAID' ? 'bg-emerald-700 text-white' : 'bg-amber-600 text-white'
            }`}>
              ORDER STATUS: {data.status}
            </div>
            <div className="p-6">
              <h2 className="text-2xl font-mono font-bold text-[#FFBD59] mb-1">{data.orderCode}</h2>
              <p className="text-zinc-300 text-sm mb-6">{data.customerName}</p>

              <h3 className="font-heading font-bold mb-2 text-xs text-zinc-400 uppercase tracking-wider">Line Items</h3>
              <ul className="mb-6 space-y-2">
                {data.items?.map((item: any, i: number) => (
                  <li key={i} className="flex justify-between bg-[#041F1E] p-3 rounded-xl border border-[#084746] text-xs font-mono">
                    <span className="text-white">{item.name}</span>
                    <span className="font-bold text-[#FFBD59]">Size: {item.size}</span>
                  </li>
                ))}
              </ul>

              {data.status === 'PAID' && (
                <button
                  onClick={markCollected}
                  className="w-full bg-[#FFBD59] hover:bg-[#FFE0A3] text-[#052322] font-heading font-black py-3 rounded-xl transition-colors text-xs uppercase tracking-wider mb-3 shadow-md"
                >
                  Mark as Collected
                </button>
              )}

              <button
                onClick={() => { setData(null); setCode(''); }}
                className="w-full bg-[#084746] hover:bg-[#0D5F5E] text-white py-2.5 rounded-xl font-heading font-bold transition-colors text-xs uppercase tracking-wider"
              >
                Scan Another Code
              </button>
            </div>
          </div>
        )}

        {!data && cameraError && (
          <p className="text-amber-300 text-center text-xs mb-3 font-mono bg-amber-950/40 border border-amber-500/30 rounded-xl p-2.5">
            {cameraError}
          </p>
        )}

        {!data && (
          <div className="w-full">
            <p className="text-center text-zinc-400 text-xs font-mono mb-3">
              Or enter Pass / Order Code / Student ID manually:
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={code}
                onChange={e => setCode(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && lookup()}
                className="flex-1 bg-[#052322] border border-[#084746] rounded-xl px-4 py-3 text-sm font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-[#FFBD59] uppercase"
                placeholder="e.g. K25008223 or KCLMC-25-0042"
              />
              <button
                onClick={() => lookup()}
                disabled={loading}
                className="bg-[#FFBD59] hover:bg-[#FFE0A3] text-[#052322] px-5 py-3 rounded-xl font-heading font-black transition-colors disabled:opacity-50 text-xs uppercase tracking-wider shadow-md"
              >
                {loading ? '...' : 'Verify'}
              </button>
            </div>
            {error && <p className="text-red-400 text-center text-xs mt-3 font-mono">{error}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
