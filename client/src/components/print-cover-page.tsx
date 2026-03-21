import QRCode from "react-qr-code";

interface PrintCoverPageProps {
  url: string;
  jobId: string;
  score: number;
  createdAt?: string | Date | null;
}

export function PrintCoverPage({ url, jobId, score, createdAt }: PrintCoverPageProps) {
  const dateStr = createdAt
    ? new Date(createdAt).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : new Date().toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
      });

  const baseUrl = import.meta.env.VITE_APP_URL || "https://genready.ai";
  const reportUrl = `${baseUrl}/report/${jobId}`;

  // Score color
  const scoreColor = score >= 85 ? "#10b981" : score >= 50 ? "#f59e0b" : "#ef4444";
  const scoreBg = score >= 85 ? "#ecfdf5" : score >= 50 ? "#fffbeb" : "#fef2f2";
  const scoreLabel = score >= 85 ? "Excellent" : score >= 50 ? "Needs Work" : "Poor";

  let domain = url;
  try { domain = new URL(url).hostname; } catch {}

  return (
    <div
      style={{
        pageBreakAfter: "always",
        breakAfter: "page",
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: "60px 40px",
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        color: "#1e293b",
        position: "relative",
      }}
    >
      {/* Top decoration line */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: "4px",
          background: "linear-gradient(90deg, #3b82f6, #8b5cf6, #3b82f6)",
        }}
      />

      {/* Logo / Wordmark */}
      <div
        style={{
          fontSize: "32px",
          fontWeight: 800,
          letterSpacing: "6px",
          color: "#3b82f6",
          marginBottom: "8px",
        }}
      >
        GENREADY
      </div>

      {/* Tagline */}
      <div
        style={{
          fontSize: "14px",
          color: "#94a3b8",
          letterSpacing: "1px",
          marginBottom: "64px",
        }}
      >
        How ready is your website for AI?
      </div>

      {/* Title */}
      <h1
        style={{
          fontSize: "36px",
          fontWeight: 700,
          color: "#0f172a",
          margin: "0 0 12px 0",
          textAlign: "center",
        }}
      >
        AI Readiness Report
      </h1>

      {/* URL */}
      <div
        style={{
          fontSize: "18px",
          color: "#475569",
          marginBottom: "8px",
          textAlign: "center",
          wordBreak: "break-all",
        }}
      >
        {domain}
      </div>

      {/* Date */}
      <div
        style={{
          fontSize: "14px",
          color: "#94a3b8",
          marginBottom: "56px",
        }}
      >
        {dateStr}
      </div>

      {/* Score — hero element */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          marginBottom: "56px",
        }}
      >
        <div
          style={{
            width: "180px",
            height: "180px",
            borderRadius: "50%",
            background: scoreBg,
            border: `6px solid ${scoreColor}`,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              fontSize: "64px",
              fontWeight: 800,
              color: scoreColor,
              lineHeight: 1,
            }}
          >
            {score}
          </div>
          <div
            style={{
              fontSize: "14px",
              fontWeight: 600,
              color: scoreColor,
              marginTop: "4px",
              textTransform: "uppercase",
              letterSpacing: "1px",
            }}
          >
            / 100
          </div>
        </div>
        <div
          style={{
            marginTop: "16px",
            fontSize: "18px",
            fontWeight: 600,
            color: scoreColor,
          }}
        >
          {scoreLabel}
        </div>
      </div>

      {/* Spacer */}
      <div style={{ flex: 1 }} />

      {/* QR Code */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        <div
          style={{
            padding: "8px",
            background: "white",
            borderRadius: "8px",
            border: "1px solid #e2e8f0",
          }}
        >
          <QRCode value={reportUrl} size={110} level="M" />
        </div>
        <div
          style={{
            fontSize: "11px",
            color: "#94a3b8",
            marginTop: "10px",
            textAlign: "center",
          }}
        >
          Scan to view interactive report
        </div>
      </div>

      {/* Bottom decoration */}
      <div
        style={{
          position: "absolute",
          bottom: "24px",
          fontSize: "10px",
          color: "#cbd5e1",
          letterSpacing: "0.5px",
        }}
      >
        Generated by GenReady — genready.ai
      </div>
    </div>
  );
}
