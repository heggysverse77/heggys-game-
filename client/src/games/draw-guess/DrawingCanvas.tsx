import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import type { StrokeSegment } from './drawGuess.events';

/** Reference width that stroke sizes are relative to, so lines scale with the canvas. */
const REF_WIDTH = 600;
const FLUSH_MS = 40;

export interface DrawingCanvasHandle {
  addSegment: (segment: StrokeSegment) => void;
  load: (segments: StrokeSegment[]) => void;
  clear: () => void;
}

interface DrawingCanvasProps {
  canDraw: boolean;
  color: string;
  size: number;
  /** called with each batch of points the local drawer adds */
  onSegment?: (segment: StrokeSegment) => void;
}

/**
 * Shared drawing surface (4:3). Coordinates are normalized to 0..1 so every screen size
 * shows the same picture; the canvas redraws itself when resized.
 */
const DrawingCanvas = forwardRef<DrawingCanvasHandle, DrawingCanvasProps>(function DrawingCanvas(
  { canDraw, color, size, onSegment },
  ref
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const segments = useRef<StrokeSegment[]>([]);
  const drawing = useRef<{ strokeId: string; last: [number, number]; buffer: [number, number][] } | null>(null);
  const flushTimer = useRef<number | null>(null);

  const ctx = () => canvasRef.current?.getContext('2d') ?? null;

  const paintSegment = useCallback((seg: StrokeSegment) => {
    const c = ctx();
    const canvas = canvasRef.current;
    if (!c || !canvas) return;
    const w = canvas.width;
    const h = canvas.height;
    c.strokeStyle = seg.color;
    c.fillStyle = seg.color;
    c.lineWidth = Math.max(1, (seg.size * w) / REF_WIDTH);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    if (seg.points.length === 1) {
      const [x, y] = seg.points[0];
      c.beginPath();
      c.arc(x * w, y * h, c.lineWidth / 2, 0, Math.PI * 2);
      c.fill();
      return;
    }
    c.beginPath();
    seg.points.forEach(([x, y], i) => (i === 0 ? c.moveTo(x * w, y * h) : c.lineTo(x * w, y * h)));
    c.stroke();
  }, []);

  const repaint = useCallback(() => {
    const c = ctx();
    const canvas = canvasRef.current;
    if (!c || !canvas) return;
    c.fillStyle = '#FFFFFF';
    c.fillRect(0, 0, canvas.width, canvas.height);
    segments.current.forEach(paintSegment);
  }, [paintSegment]);

  // Keep the backing store matched to the displayed size (crisp on high-DPI screens)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = Math.round(canvas.clientWidth * dpr);
      const height = Math.round(canvas.clientHeight * dpr);
      if (width && height && (canvas.width !== width || canvas.height !== height)) {
        canvas.width = width;
        canvas.height = height;
        repaint();
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [repaint]);

  useImperativeHandle(
    ref,
    () => ({
      addSegment: (seg) => {
        segments.current.push(seg);
        paintSegment(seg);
      },
      load: (segs) => {
        segments.current = [...segs];
        repaint();
      },
      clear: () => {
        segments.current = [];
        repaint();
      },
    }),
    [paintSegment, repaint]
  );

  const toPoint = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    return [Math.round(Math.min(1, Math.max(0, x)) * 10000) / 10000, Math.round(Math.min(1, Math.max(0, y)) * 10000) / 10000];
  };

  /** Sends buffered points; each batch starts at the previous batch's last point so lines join. */
  const flush = useCallback(
    (from: [number, number] | null) => {
      const d = drawing.current;
      if (!d || d.buffer.length === 0) return;
      const points = from ? [from, ...d.buffer] : d.buffer;
      const seg: StrokeSegment = { strokeId: d.strokeId, color, size, points };
      segments.current.push(seg);
      onSegment?.(seg);
      d.last = d.buffer[d.buffer.length - 1];
      d.buffer = [];
    },
    [color, size, onSegment]
  );

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canDraw) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toPoint(e);
    drawing.current = { strokeId: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, last: p, buffer: [p] };
    paintSegment({ strokeId: '', color, size, points: [p] });
    flush(null);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drawing.current;
    if (!canDraw || !d) return;
    const p = toPoint(e);
    const prev = d.buffer.length ? d.buffer[d.buffer.length - 1] : d.last;
    if (prev[0] === p[0] && prev[1] === p[1]) return;
    paintSegment({ strokeId: '', color, size, points: [prev, p] });
    d.buffer.push(p);
    if (d.buffer.length >= 150) flush(d.last);
    else if (flushTimer.current === null) {
      flushTimer.current = window.setTimeout(() => {
        flushTimer.current = null;
        if (drawing.current) flush(drawing.current.last);
      }, FLUSH_MS);
    }
  };

  const endStroke = () => {
    if (flushTimer.current !== null) {
      window.clearTimeout(flushTimer.current);
      flushTimer.current = null;
    }
    if (drawing.current) flush(drawing.current.last);
    drawing.current = null;
  };

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endStroke}
      onPointerCancel={endStroke}
      onPointerLeave={endStroke}
      aria-label={canDraw ? 'لوحة الرسم' : 'رسمة اللاعب'}
      style={{
        width: '100%',
        aspectRatio: '4 / 3',
        display: 'block',
        background: '#FFFFFF',
        border: '2px solid #1A1A1A',
        borderRadius: 16,
        boxShadow: '4px 4px 0px #1A1A1A',
        touchAction: 'none',
        cursor: canDraw ? 'crosshair' : 'default',
      }}
    />
  );
});

export default DrawingCanvas;
