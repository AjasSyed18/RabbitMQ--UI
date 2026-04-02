import { useState, useEffect, useRef, useCallback } from "react";

const EXCHANGES = {
  direct: {
    label: "Direct",
    icon: "→",
    color: "#00D4FF",
    desc: "Routes to queue with exact routing key match",
    queues: [
      { id: "q1", name: "orders.queue", key: "orders", color: "#00D4FF" },
      { id: "q2", name: "payments.queue", key: "payments", color: "#00D4FF" },
      { id: "q3", name: "notifications.queue", key: "notifications", color: "#00D4FF" },
    ],
  },
  topic: {
    label: "Topic",
    icon: "#",
    color: "#A78BFA",
    desc: "Routes using wildcard pattern matching (* = one word, # = many)",
    queues: [
      { id: "q1", name: "logs.error.*", key: "logs.error.*", color: "#A78BFA" },
      { id: "q2", name: "logs.#", key: "logs.#", color: "#A78BFA" },
      { id: "q3", name: "*.warning.app", key: "*.warning.app", color: "#A78BFA" },
    ],
  },
  fanout: {
    label: "Fanout",
    icon: "⊕",
    color: "#34D399",
    desc: "Broadcasts message to ALL bound queues, ignores routing key",
    queues: [
      { id: "q1", name: "service-a.queue", key: "*", color: "#34D399" },
      { id: "q2", name: "service-b.queue", key: "*", color: "#34D399" },
      { id: "q3", name: "service-c.queue", key: "*", color: "#34D399" },
    ],
  },
  headers: {
    label: "Headers",
    icon: "≡",
    color: "#FB923C",
    desc: "Routes based on message header attributes (x-match: all/any)",
    queues: [
      { id: "q1", name: "priority.high", key: "priority=high", color: "#FB923C", headers: { priority: "high" } },
      { id: "q2", name: "region.us-east", key: "region=us-east", color: "#FB923C", headers: { region: "us-east" } },
      { id: "q3", name: "type.critical", key: "type=critical,priority=high", color: "#FB923C", headers: { type: "critical", priority: "high" } },
    ],
  },
};

function matchQueues(type, routingKey, headers) {
  const qs = EXCHANGES[type].queues;
  if (type === "fanout") return qs.map((q) => ({ ...q, matched: true, reason: "Fanout broadcasts to all queues" }));
  if (type === "direct") {
    return qs.map((q) => ({
      ...q,
      matched: q.key === routingKey,
      reason: q.key === routingKey ? `Exact match: "${routingKey}" = "${q.key}"` : `No match: "${routingKey}" ≠ "${q.key}"`,
    }));
  }
  if (type === "topic") {
    return qs.map((q) => {
      const pattern = q.key;
      const regexStr = "^" + pattern.replace(/\./g, "\\.").replace(/\*/g, "[^.]+").replace(/#/g, ".*") + "$";
      const matched = new RegExp(regexStr).test(routingKey);
      return { ...q, matched, reason: matched ? `Pattern "${pattern}" matches "${routingKey}"` : `Pattern "${pattern}" does not match "${routingKey}"` };
    });
  }
  if (type === "headers") {
    return qs.map((q) => {
      const pairs = q.key.split(",").map((p) => p.split("="));
      const matched = pairs.every(([k, v]) => headers[k] === v);
      return { ...q, matched, reason: matched ? `All header conditions met` : `Header conditions not met` };
    });
  }
  return qs.map((q) => ({ ...q, matched: false, reason: "" }));
}

function Particle({ x1, y1, x2, y2, color, delay, onDone }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const t = setTimeout(() => {
      el.style.transition = "none";
      el.style.left = x1 + "px";
      el.style.top = y1 + "px";
      el.style.opacity = "1";
      el.style.transform = "scale(1)";
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          el.style.transition = "left 0.6s cubic-bezier(.4,0,.2,1), top 0.6s cubic-bezier(.4,0,.2,1), opacity 0.2s 0.5s";
          el.style.left = x2 + "px";
          el.style.top = y2 + "px";
          el.style.opacity = "0";
          setTimeout(() => onDone && onDone(), 700);
        });
      });
    }, delay);
    return () => clearTimeout(t);
  }, [x1, y1, x2, y2, delay]);
  return (
    <div
      ref={ref}
      style={{
        position: "absolute",
        width: 12,
        height: 12,
        borderRadius: "50%",
        background: color,
        boxShadow: `0 0 8px ${color}, 0 0 20px ${color}55`,
        pointerEvents: "none",
        zIndex: 100,
        opacity: 0,
        left: x1,
        top: y1,
        transform: "translate(-50%,-50%)",
      }}
    />
  );
}

export default function App() {
  const [exchangeType, setExchangeType] = useState("direct");
  const [message, setMessage] = useState("Hello, World!");
  const [routingKey, setRoutingKey] = useState("orders");
  const [headerInput, setHeaderInput] = useState("priority=high,region=us-east");
  const [sending, setSending] = useState(false);
  const [phase, setPhase] = useState(null); // null | 'toExchange' | 'toQueues' | 'toConsumers' | 'done'
  const [matchedQueues, setMatchedQueues] = useState([]);
  const [particles, setParticles] = useState([]);
  const [highlightedQueues, setHighlightedQueues] = useState([]);
  const [highlightedConsumers, setHighlightedConsumers] = useState([]);
  const [exchangeGlow, setExchangeGlow] = useState(false);
  const [producerGlow, setProducerGlow] = useState(false);
  const [log, setLog] = useState([]);
  const containerRef = useRef(null);
  const producerRef = useRef(null);
  const exchangeRef = useRef(null);
  const queueRefs = useRef({});
  const consumerRefs = useRef({});

  const ex = EXCHANGES[exchangeType];

  const parseHeaders = () => {
    const h = {};
    headerInput.split(",").forEach((pair) => {
      const [k, v] = pair.split("=");
      if (k && v) h[k.trim()] = v.trim();
    });
    return h;
  };

  const getCenter = (ref) => {
    if (!ref?.current || !containerRef?.current) return { x: 0, y: 0 };
    const cr = containerRef.current.getBoundingClientRect();
    const r = ref.current.getBoundingClientRect();
    return { x: r.left - cr.left + r.width / 2, y: r.top - cr.top + r.height / 2 };
  };

  const handleSend = useCallback(async () => {
    if (sending) return;
    setSending(true);
    setPhase(null);
    setHighlightedQueues([]);
    setHighlightedConsumers([]);
    setExchangeGlow(false);
    setProducerGlow(false);
    setLog([]);

    const headers = parseHeaders();
    const matched = matchQueues(exchangeType, routingKey, headers);
    setMatchedQueues(matched);

    const newLog = [`📤 Producer sends: "${message}"`];
    if (exchangeType !== "fanout") newLog.push(`🔑 Routing key: "${routingKey}"`);
    if (exchangeType === "headers") newLog.push(`📋 Headers: ${JSON.stringify(headers)}`);
    newLog.push(`📡 Exchange type: ${ex.label}`);

    // Phase 1: producer glow
    setProducerGlow(true);
    setPhase("toExchange");
    await new Promise((r) => setTimeout(r, 300));

    // Particle: producer → exchange
    const pc = getCenter(producerRef);
    const ec = getCenter(exchangeRef);
    setParticles([{ id: "p1", x1: pc.x, y1: pc.y, x2: ec.x, y2: ec.y, color: ex.color, delay: 0 }]);
    await new Promise((r) => setTimeout(r, 750));

    setExchangeGlow(true);
    setProducerGlow(false);
    newLog.push(`⚡ Exchange evaluating routing...`);
    setLog([...newLog]);
    setPhase("toQueues");
    await new Promise((r) => setTimeout(r, 400));

    // Particles: exchange → queues
    const qParticles = matched.map((q, i) => {
      const qc = getCenter(queueRefs.current[q.id]);
      return { id: `q${i}`, x1: ec.x, y1: ec.y, x2: qc.x, y2: qc.y, color: q.matched ? ex.color : "#444", delay: i * 100 };
    });
    setParticles(qParticles);
    await new Promise((r) => setTimeout(r, 800));

    setHighlightedQueues(matched.map((q) => q.id));
    setExchangeGlow(false);
    matched.forEach((q) => {
      newLog.push(q.matched ? `✅ ${q.name}: ${q.reason}` : `❌ ${q.name}: ${q.reason}`);
    });
    setLog([...newLog]);
    setPhase("toConsumers");
    await new Promise((r) => setTimeout(r, 500));

    // Particles: queues → consumers (matched only)
    const matchedOnly = matched.filter((q) => q.matched);
    const cParticles = matchedOnly.map((q, i) => {
      const qc = getCenter(queueRefs.current[q.id]);
      const cc = getCenter(consumerRefs.current[q.id]);
      return { id: `c${i}`, x1: qc.x, y1: qc.y, x2: cc.x, y2: cc.y, color: ex.color, delay: i * 150 };
    });
    setParticles(cParticles);
    await new Promise((r) => setTimeout(r, 900));

    setHighlightedConsumers(matchedOnly.map((q) => q.id));
    newLog.push(`🎯 ${matchedOnly.length} consumer(s) received the message`);
    setLog([...newLog]);
    setPhase("done");
    setSending(false);
  }, [sending, exchangeType, routingKey, headerInput, message]);

  const handleReplay = () => {
    setPhase(null);
    setHighlightedQueues([]);
    setHighlightedConsumers([]);
    setParticles([]);
    setLog([]);
    setMatchedQueues([]);
    setTimeout(handleSend, 100);
  };

  return (
    <div style={{ minHeight: "100vh", background: "#0A0D14", fontFamily: "'IBM Plex Mono', monospace", color: "#E2E8F0", padding: "24px 16px" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@300;400;500;600&family=Space+Grotesk:wght@400;600;700&display=swap');
        * { box-sizing: border-box; }
        ::-webkit-scrollbar { width: 4px; } ::-webkit-scrollbar-track { background: #111; } ::-webkit-scrollbar-thumb { background: #333; }
        .ex-tab { cursor: pointer; padding: 8px 16px; border-radius: 6px; font-family: 'IBM Plex Mono'; font-size: 12px; font-weight: 500; border: 1px solid #222; background: #111; color: #888; transition: all 0.2s; }
        .ex-tab:hover { border-color: #444; color: #ccc; }
        .ex-tab.active { color: #0A0D14; font-weight: 600; }
        input, textarea { background: #0F1219; border: 1px solid #222; color: #E2E8F0; padding: 8px 12px; border-radius: 6px; font-family: 'IBM Plex Mono'; font-size: 13px; width: 100%; outline: none; transition: border-color 0.2s; }
        input:focus, textarea:focus { border-color: #444; }
        .send-btn { cursor: pointer; padding: 10px 28px; border-radius: 8px; font-family: 'IBM Plex Mono'; font-weight: 600; font-size: 13px; border: none; transition: all 0.2s; letter-spacing: 0.05em; }
        .send-btn:disabled { opacity: 0.4; cursor: not-allowed; }
        .node-box { border-radius: 10px; display: flex; flex-direction: column; align-items: center; justify-content: center; transition: all 0.35s; }
        .flow-line { position: absolute; background: #1E2433; transition: background 0.3s; }
        .pulse-ring { position: absolute; border-radius: 50%; animation: pulseRing 1.5s ease-out infinite; }
        @keyframes pulseRing { 0% { transform: scale(0.8); opacity: 0.8; } 100% { transform: scale(2.5); opacity: 0; } }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }
        .log-entry { animation: fadeIn 0.3s ease; }
      `}</style>

      <div style={{ maxWidth: 1100, margin: "0 auto" }}>
        {/* Header */}
        <div style={{ marginBottom: 28, textAlign: "center" }}>
          <div style={{ fontSize: 11, color: "#4A5568", letterSpacing: "0.2em", marginBottom: 8 }}>MESSAGE BROKER VISUALIZER</div>
          <h1 style={{ fontFamily: "'Space Grotesk', sans-serif", fontSize: 28, fontWeight: 700, margin: 0, background: "linear-gradient(90deg, #00D4FF, #A78BFA)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>
            Message Flow Explorer
          </h1>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "340px 1fr", gap: 20 }}>
          {/* Left: Controls */}
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Exchange type */}
            <div style={{ background: "#0F1219", border: "1px solid #1A2030", borderRadius: 12, padding: 18 }}>
              <div style={{ fontSize: 10, color: "#4A5568", letterSpacing: "0.15em", marginBottom: 12 }}>EXCHANGE TYPE</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 12 }}>
                {Object.entries(EXCHANGES).map(([key, val]) => (
                  <button
                    key={key}
                    className={`ex-tab${exchangeType === key ? " active" : ""}`}
                    style={exchangeType === key ? { background: val.color, borderColor: val.color } : {}}
                    onClick={() => { setExchangeType(key); setPhase(null); setMatchedQueues([]); setLog([]); setHighlightedQueues([]); setHighlightedConsumers([]); }}
                  >
                    <span style={{ marginRight: 6 }}>{val.icon}</span>{val.label}
                  </button>
                ))}
              </div>
              <div style={{ fontSize: 11, color: "#4A5568", lineHeight: 1.6, padding: "8px 10px", background: "#080B10", borderRadius: 6, borderLeft: `2px solid ${ex.color}` }}>
                {ex.desc}
              </div>
            </div>

            {/* Message */}
            <div style={{ background: "#0F1219", border: "1px solid #1A2030", borderRadius: 12, padding: 18 }}>
              <div style={{ fontSize: 10, color: "#4A5568", letterSpacing: "0.15em", marginBottom: 10 }}>MESSAGE PAYLOAD</div>
              <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} style={{ resize: "none" }} placeholder="Enter message..." />
            </div>

            {/* Routing config */}
            {exchangeType !== "fanout" && (
              <div style={{ background: "#0F1219", border: "1px solid #1A2030", borderRadius: 12, padding: 18 }}>
                {exchangeType === "headers" ? (
                  <>
                    <div style={{ fontSize: 10, color: "#4A5568", letterSpacing: "0.15em", marginBottom: 6 }}>HEADERS (key=val,key=val)</div>
                    <input value={headerInput} onChange={(e) => setHeaderInput(e.target.value)} placeholder="priority=high,region=us-east" />
                    <div style={{ fontSize: 10, color: "#4A5568", marginTop: 8 }}>Queue bindings: priority=high | region=us-east | type=critical,priority=high</div>
                  </>
                ) : (
                  <>
                    <div style={{ fontSize: 10, color: "#4A5568", letterSpacing: "0.15em", marginBottom: 6 }}>
                      {exchangeType === "topic" ? "ROUTING KEY (e.g. logs.error.app)" : "ROUTING KEY"}
                    </div>
                    <input value={routingKey} onChange={(e) => setRoutingKey(e.target.value)} placeholder={exchangeType === "topic" ? "logs.error.app" : "orders"} />
                    {exchangeType === "topic" && (
                      <div style={{ fontSize: 10, color: "#4A5568", marginTop: 8, lineHeight: 1.6 }}>
                        Queue patterns: logs.error.* | logs.# | *.warning.app
                      </div>
                    )}
                    {exchangeType === "direct" && (
                      <div style={{ fontSize: 10, color: "#4A5568", marginTop: 8 }}>
                        Queue keys: orders | payments | notifications
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Send button */}
            <div style={{ display: "flex", gap: 10 }}>
              <button className="send-btn" disabled={sending} onClick={handleSend} style={{ flex: 1, background: ex.color, color: "#0A0D14", boxShadow: sending ? "none" : `0 0 20px ${ex.color}44` }}>
                {sending ? "▶ SENDING..." : "▶ SEND MESSAGE"}
              </button>
              {phase === "done" && (
                <button className="send-btn" onClick={handleReplay} style={{ background: "#1A2030", color: ex.color, border: `1px solid ${ex.color}55` }}>
                  ↺
                </button>
              )}
            </div>

            {/* Log */}
            {log.length > 0 && (
              <div style={{ background: "#080B10", border: "1px solid #1A2030", borderRadius: 12, padding: 14, maxHeight: 200, overflowY: "auto" }}>
                <div style={{ fontSize: 10, color: "#4A5568", letterSpacing: "0.15em", marginBottom: 10 }}>ROUTING LOG</div>
                {log.map((entry, i) => (
                  <div key={i} className="log-entry" style={{ fontSize: 11, color: entry.startsWith("✅") ? "#34D399" : entry.startsWith("❌") ? "#F87171" : "#94A3B8", marginBottom: 5, lineHeight: 1.5 }}>
                    {entry}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right: Visualization */}
          <div ref={containerRef} style={{ background: "#0B0E16", border: "1px solid #1A2030", borderRadius: 16, padding: 24, position: "relative", minHeight: 480, overflow: "hidden" }}>
            <div style={{ fontSize: 10, color: "#2A3448", letterSpacing: "0.15em", marginBottom: 20 }}>FLOW VISUALIZATION</div>

            {/* Particle layer */}
            {particles.map((p) => (
              <Particle key={p.id + phase} x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} color={p.color} delay={p.delay} />
            ))}

            {/* Layout */}
            <div style={{ display: "flex", alignItems: "center", gap: 0, height: "100%", minHeight: 400 }}>
              {/* Producer */}
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", minWidth: 90 }}>
                <div ref={producerRef} className="node-box" style={{
                  width: 80, height: 80, background: producerGlow ? "#0A0D14" : "#0D1120",
                  border: `2px solid ${producerGlow ? ex.color : "#1E2840"}`,
                  boxShadow: producerGlow ? `0 0 24px ${ex.color}88` : "none",
                  position: "relative"
                }}>
                  {producerGlow && <div className="pulse-ring" style={{ width: 40, height: 40, border: `2px solid ${ex.color}`, top: "50%", left: "50%", transform: "translate(-50%,-50%)" }} />}
                  <div style={{ fontSize: 26 }}>📦</div>
                  <div style={{ fontSize: 9, color: "#4A5568", marginTop: 2 }}>PRODUCER</div>
                </div>
              </div>

              {/* Line producer → exchange */}
              <div style={{ flex: 1, height: 2, background: phase === "toExchange" ? ex.color : "#1A2433", transition: "background 0.5s", boxShadow: phase === "toExchange" ? `0 0 8px ${ex.color}` : "none" }} />

              {/* Exchange */}
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", minWidth: 100 }}>
                <div ref={exchangeRef} className="node-box" style={{
                  width: 88, height: 88, background: exchangeGlow ? "#0A0D14" : "#0D1120",
                  border: `2px solid ${exchangeGlow ? ex.color : "#1E2840"}`,
                  boxShadow: exchangeGlow ? `0 0 32px ${ex.color}99` : "none",
                  position: "relative",
                }}>
                  {exchangeGlow && <div className="pulse-ring" style={{ width: 44, height: 44, border: `2px solid ${ex.color}`, top: "50%", left: "50%", transform: "translate(-50%,-50%)" }} />}
                  <div style={{ fontSize: 28, fontWeight: 700, color: ex.color }}>{ex.icon}</div>
                  <div style={{ fontSize: 9, color: ex.color, marginTop: 2, opacity: 0.8 }}>{ex.label.toUpperCase()}</div>
                  <div style={{ fontSize: 8, color: "#2A3448", marginTop: 1 }}>EXCHANGE</div>
                </div>
              </div>

              {/* Lines + Queues + Consumers */}
              <div style={{ flex: 2, display: "flex", flexDirection: "column", gap: 16 }}>
                {ex.queues.map((q, i) => {
                  const isHighlightedQ = highlightedQueues.includes(q.id);
                  const isHighlightedC = highlightedConsumers.includes(q.id);
                  const matched = matchedQueues.find((m) => m.id === q.id);
                  const isMatched = matched?.matched ?? null;
                  const lineColor = isHighlightedQ ? (isMatched ? ex.color : "#3A1A1A") : "#1A2433";

                  return (
                    <div key={q.id} style={{ display: "flex", alignItems: "center", gap: 0 }}>
                      {/* Line exchange → queue */}
                      <div style={{ flex: 1, height: 2, background: lineColor, transition: "background 0.4s", boxShadow: (isHighlightedQ && isMatched) ? `0 0 8px ${ex.color}` : "none" }} />

                      {/* Queue */}
                      <div ref={(el) => (queueRefs.current[q.id] = { current: el })} className="node-box" style={{
                        width: 130, height: 52, background: "#0D1120",
                        border: `1.5px solid ${isHighlightedQ ? (isMatched ? ex.color : "#3A1010") : "#1E2840"}`,
                        boxShadow: (isHighlightedQ && isMatched) ? `0 0 14px ${ex.color}55` : "none",
                        padding: "0 10px", flexDirection: "row", gap: 8, justifyContent: "flex-start",
                        transition: "all 0.35s"
                      }}>
                        <div style={{ fontSize: 14, opacity: isHighlightedQ ? 1 : 0.4 }}>
                          {isMatched === true ? "📬" : isMatched === false ? "📭" : "📮"}
                        </div>
                        <div>
                          <div style={{ fontSize: 9, fontWeight: 600, color: isHighlightedQ ? (isMatched ? ex.color : "#553333") : "#3A4A5A", lineHeight: 1.3 }}>{q.name}</div>
                          <div style={{ fontSize: 8, color: "#2A3448", marginTop: 1 }}>QUEUE</div>
                        </div>
                      </div>

                      {/* Line queue → consumer */}
                      <div style={{ width: 32, height: 2, background: isHighlightedC ? ex.color : "#1A2433", transition: "background 0.4s", boxShadow: isHighlightedC ? `0 0 8px ${ex.color}` : "none" }} />

                      {/* Consumer */}
                      <div ref={(el) => (consumerRefs.current[q.id] = { current: el })} className="node-box" style={{
                        width: 68, height: 52, background: "#0D1120",
                        border: `1.5px solid ${isHighlightedC ? ex.color : "#1E2840"}`,
                        boxShadow: isHighlightedC ? `0 0 14px ${ex.color}55` : "none",
                        transition: "all 0.35s",
                      }}>
                        <div style={{ fontSize: 18, opacity: isHighlightedC ? 1 : 0.4 }}>⚙️</div>
                        <div style={{ fontSize: 8, color: isHighlightedC ? ex.color : "#2A3448", marginTop: 1 }}>CONSUMER</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Legend */}
            <div style={{ position: "absolute", bottom: 16, right: 20, display: "flex", gap: 16 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <div style={{ width: 8, height: 8, borderRadius: "50%", background: ex.color }} />
                <span style={{ fontSize: 9, color: "#4A5568" }}>MATCHED</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <div style={{ width: 8, height: 8, borderRadius: "50%", background: "#3A1010", border: "1px solid #553333" }} />
                <span style={{ fontSize: 9, color: "#4A5568" }}>UNMATCHED</span>
              </div>
            </div>

            {/* Idle state hint */}
            {!phase && (
              <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
                <div style={{ textAlign: "center", opacity: 0.25 }}>
                  <div style={{ fontSize: 36, marginBottom: 8 }}>▶</div>
                  <div style={{ fontSize: 11, color: "#4A5568" }}>Press SEND MESSAGE to animate</div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}