import { useEffect, useRef } from "react";

function radarToCanvas(xMm, yMm, originX, originY, radius, maxRangeMm) {
  const scale = radius / maxRangeMm;
  return {
    px: originX + xMm * scale,
    py: originY - yMm * scale
  };
}

export default function RadarCanvas({ activeTargets, trailPoints, servoAngle, maxRangeMm }) {
  const canvasRef = useRef(null);
  const dataRef = useRef({ activeTargets, trailPoints, servoAngle, maxRangeMm });
  const sweepRef = useRef({ deg: -60, dir: 1 });

  dataRef.current = { activeTargets, trailPoints, servoAngle, maxRangeMm };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const resize = () => {
      const rect = canvas.parentElement.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(300, Math.floor(rect.width * dpr));
      canvas.height = Math.max(240, Math.floor(rect.height * dpr));
    };

    resize();
    window.addEventListener("resize", resize);

    let rafId = 0;
    const render = (nowMs) => {
      const { activeTargets: targets, trailPoints: trail, servoAngle: servo, maxRangeMm: rangeMm } =
        dataRef.current;

      const ctx = canvas.getContext("2d");
      const w = canvas.width;
      const h = canvas.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      ctx.clearRect(0, 0, w, h);

      const originX = w / 2;
      const originY = h - 26 * dpr;
      const radius = Math.min(w * 0.45, h - 46 * dpr);
      const startAngle = -Math.PI / 2 - Math.PI / 3;
      const endAngle = -Math.PI / 2 + Math.PI / 3;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(originX, originY);
      ctx.arc(originX, originY, radius, startAngle, endAngle);
      ctx.closePath();
      ctx.fillStyle = "rgba(12, 42, 34, 0.42)";
      ctx.fill();
      ctx.clip();

      // Sweeping phosphor beam within ±60° FOV
      sweepRef.current.deg += sweepRef.current.dir * 0.9;
      if (sweepRef.current.deg >= 60) {
        sweepRef.current.deg = 60;
        sweepRef.current.dir = -1;
      } else if (sweepRef.current.deg <= -60) {
        sweepRef.current.deg = -60;
        sweepRef.current.dir = 1;
      }

      const beamRad = -Math.PI / 2 + (sweepRef.current.deg * Math.PI) / 180;
      const trailSpan = sweepRef.current.dir * -0.26;
      const grad = ctx.createRadialGradient(originX, originY, 0, originX, originY, radius);
      grad.addColorStop(0, "rgba(24, 224, 141, 0.25)");
      grad.addColorStop(1, "rgba(24, 224, 141, 0.04)");

      ctx.beginPath();
      ctx.moveTo(originX, originY);
      ctx.arc(
        originX,
        originY,
        radius,
        Math.min(beamRad, beamRad + trailSpan),
        Math.max(beamRad, beamRad + trailSpan)
      );
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(originX, originY);
      ctx.lineTo(originX + Math.cos(beamRad) * radius, originY + Math.sin(beamRad) * radius);
      ctx.strokeStyle = "rgba(105, 255, 190, 0.55)";
      ctx.lineWidth = 2 * dpr;
      ctx.stroke();

      // Servo aim indicator (180=left, 90=up, 0=right)
      const servoOffsetDeg = Math.max(-60, Math.min(60, 90 - servo));
      const servoRad = -Math.PI / 2 + (servoOffsetDeg * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(originX, originY);
      ctx.arc(originX, originY, radius * 0.94, servoRad - 0.06, servoRad + 0.06);
      ctx.closePath();
      ctx.fillStyle = "rgba(56, 189, 248, 0.16)";
      ctx.fill();

      ctx.beginPath();
      ctx.setLineDash([5 * dpr, 5 * dpr]);
      ctx.moveTo(originX, originY);
      ctx.lineTo(originX + Math.cos(servoRad) * radius, originY + Math.sin(servoRad) * radius);
      ctx.strokeStyle = "rgba(56, 189, 248, 0.7)";
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // Range rings and azimuth lines
      const ringCount = rangeMm / 1000;
      ctx.font = `${11 * dpr}px ui-monospace, SFMono-Regular, monospace`;
      ctx.fillStyle = "rgba(126, 163, 152, 0.85)";
      ctx.textAlign = "left";

      for (let m = 1; m <= ringCount; m++) {
        const r = (m / ringCount) * radius;
        ctx.beginPath();
        ctx.arc(originX, originY, r, startAngle, endAngle);
        ctx.strokeStyle = m === ringCount ? "rgba(24, 224, 141, 0.4)" : "rgba(24, 224, 141, 0.18)";
        ctx.lineWidth = 1 * dpr;
        ctx.stroke();

        const lx = originX + Math.cos(endAngle) * r + 4 * dpr;
        const ly = originY + Math.sin(endAngle) * r + 4 * dpr;
        ctx.fillText(`${m}m`, lx, ly);
      }

      for (const deg of [-60, -30, 0, 30, 60]) {
        const a = -Math.PI / 2 + (deg * Math.PI) / 180;
        ctx.beginPath();
        ctx.moveTo(originX, originY);
        ctx.lineTo(originX + Math.cos(a) * radius, originY + Math.sin(a) * radius);
        ctx.strokeStyle = deg === 0 ? "rgba(24, 224, 141, 0.25)" : "rgba(24, 224, 141, 0.14)";
        ctx.lineWidth = 1 * dpr;
        ctx.stroke();
      }

      // Breadcrumb trail from batched frames
      for (let i = 0; i < trail.length; i++) {
        const pt = trail[i];
        const { px, py } = radarToCanvas(pt.x, pt.y, originX, originY, radius, rangeMm);
        const alpha = 0.12 + (i / Math.max(1, trail.length)) * 0.45;
        ctx.beginPath();
        ctx.arc(px, py, 3.2 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(24, 224, 141, ${alpha.toFixed(2)})`;
        ctx.fill();
      }

      // Pulsing person blips
      const pulse = (nowMs % 1600) / 1600;
      for (const target of targets) {
        const { px, py } = radarToCanvas(target.x, target.y, originX, originY, radius, rangeMm);
        const activeColor = target.fresh ? "24, 224, 141" : "245, 158, 11";

        ctx.beginPath();
        ctx.arc(px, py, (8 + pulse * 26) * dpr, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${activeColor}, ${((1 - pulse) * 0.75).toFixed(2)})`;
        ctx.lineWidth = 2 * dpr;
        ctx.stroke();

        const halo = ctx.createRadialGradient(px, py, 0, px, py, 18 * dpr);
        halo.addColorStop(0, `rgba(${activeColor}, 0.9)`);
        halo.addColorStop(1, `rgba(${activeColor}, 0)`);
        ctx.beginPath();
        ctx.arc(px, py, 18 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = halo;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(px, py, 5.5 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = target.fresh ? "#b8ffe0" : "#fde68a";
        ctx.fill();

        const label = `${(target.distanceMm / 1000).toFixed(2)}m (${target.x}, ${target.y})`;
        ctx.font = `bold ${11 * dpr}px ui-monospace, SFMono-Regular, monospace`;
        ctx.fillStyle = target.fresh ? "#c7ffe8" : "#fde68a";
        ctx.fillText(label, px + 10 * dpr, py - 8 * dpr);
      }

      // Origin marker
      ctx.beginPath();
      ctx.arc(originX, originY, 5 * dpr, 0, Math.PI * 2);
      ctx.fillStyle = "#18e08d";
      ctx.fill();

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return <canvas ref={canvasRef} className="radar-canvas" />;
}
