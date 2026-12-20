const STORAGE_KEY = "coco_gemini_key";
const MODEL_STORAGE_KEY = "coco_gemini_model";
let API_KEY = localStorage.getItem(STORAGE_KEY) || "";

const modelSelect = document.getElementById("model-select");
const savedModel = localStorage.getItem(MODEL_STORAGE_KEY);
if (savedModel && [...modelSelect.options].some((o) => o.value === savedModel)) {
  modelSelect.value = savedModel;
}
modelSelect.addEventListener("change", () => {
  localStorage.setItem(MODEL_STORAGE_KEY, modelSelect.value);
});

const SYSTEM_PROMPT = `You are Coco AI, a visual thinking engine.
Break your explanation into a structured graph of connected boxes (nodes) and directional links (edges).
Return ONLY valid JSON matching this exact schema (no markdown fences, no extra text):
{
  "nodes": [
    {
      "id": "n1",
      "type": "concept" | "action" | "result" | "diagram",
      "title": "Short heading (2-5 words)",
      "body": "Concise explanation (1-2 sentences max).",
      "svg": "Optional simple, clean black-and-white inline <svg viewBox='0 0 180 100'>...</svg> diagram if drawing helps explain this node, otherwise null."
    }
  ],
  "edges": [
    {
      "from": "n1",
      "to": "n2",
      "label": "Short verb phrase like 'leads to', 'causes', 'requires'"
    }
  ]
}
Keep graphs focused: 3 to 5 nodes. Use simple black-and-white SVG strokes (#111111) when drawing diagrams.`;

const workspace = document.getElementById("workspace");
const stage = document.getElementById("canvas-stage");
const svgLayer = document.getElementById("connections");
const emptyHint = document.getElementById("empty-hint");
const statusText = document.getElementById("status-text");
const promptInput = document.getElementById("prompt-input");
const sendBtn = document.getElementById("send-btn");
const micBtn = document.getElementById("mic-btn");
const keyboardBtn = document.getElementById("keyboard-btn");
const mobileKbBtn = document.getElementById("mobile-kb-btn");
const mobileVoiceBtn = document.getElementById("mobile-voice-btn");
const clearBtn = document.getElementById("clear-btn");

const keyModal = document.getElementById("key-modal");
const keyBtn = document.getElementById("key-btn");
const closeModal = document.getElementById("close-modal");
const saveKeyBtn = document.getElementById("save-key");
const apiKeyInput = document.getElementById("api-key-input");

const nodeMap = new Map();
const edgesList = [];
let clusterOffsetY = 50;

function sanitizeSvg(svgString) {
  if (typeof svgString !== "string" || !svgString.includes("<svg")) return null;
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgString, "image/svg+xml");
  const svg = doc.querySelector("svg");
  if (!svg || doc.querySelector("parsererror")) return null;

  svg.querySelectorAll("script, foreignObject, iframe, object, embed").forEach((el) => el.remove());
  svg.querySelectorAll("*").forEach((el) => {
    for (const attr of [...el.attributes]) {
      if (attr.name.toLowerCase().startsWith("on") || attr.value.trim().toLowerCase().startsWith("javascript:")) {
        el.removeAttribute(attr.name);
      }
    }
  });
  return svg;
}

// Mobile Keyboard Toggle
function openKeyboardMode() {
  document.body.classList.add("keyboard-open");
  setTimeout(() => promptInput.focus(), 40);
}
function closeKeyboardMode() {
  document.body.classList.remove("keyboard-open");
  promptInput.blur();
}

mobileKbBtn.addEventListener("click", openKeyboardMode);
keyboardBtn.addEventListener("click", () => {
  if (window.innerWidth <= 680) {
    closeKeyboardMode();
  } else {
    promptInput.focus();
  }
});

keyBtn.addEventListener("click", () => {
  apiKeyInput.value = API_KEY;
  keyModal.style.display = "flex";
});
closeModal.addEventListener("click", () => { keyModal.style.display = "none"; });
saveKeyBtn.addEventListener("click", () => {
  const val = apiKeyInput.value.trim();
  API_KEY = val;
  if (val) localStorage.setItem(STORAGE_KEY, val);
  else localStorage.removeItem(STORAGE_KEY);
  keyModal.style.display = "none";
});

clearBtn.addEventListener("click", () => {
  stage.querySelectorAll(".node").forEach((n) => n.remove());
  nodeMap.clear();
  edgesList.length = 0;
  clusterOffsetY = 50;
  renderEdges();
  emptyHint.style.display = "block";
  statusText.textContent = "Cleared";
});

function createNode({ id, type, title, body, svg, x, y }) {
  emptyHint.style.display = "none";
  const el = document.createElement("div");
  el.className = `node type-${type || "concept"}`;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.dataset.id = id;

  const typeEl = document.createElement("div");
  typeEl.className = "node-type";
  typeEl.textContent = type || "concept";

  const titleEl = document.createElement("div");
  titleEl.className = "node-title";
  titleEl.textContent = title || "";

  const bodyEl = document.createElement("div");
  bodyEl.className = "node-body";
  bodyEl.textContent = body || "";

  el.appendChild(typeEl);
  if (title) el.appendChild(titleEl);
  if (body) el.appendChild(bodyEl);

  const safeSvg = sanitizeSvg(svg);
  if (safeSvg) {
    const drawBox = document.createElement("div");
    drawBox.className = "node-drawing";
    drawBox.appendChild(document.importNode(safeSvg, true));
    el.appendChild(drawBox);
  }

  stage.appendChild(el);
  const record = { id, el, x, y };
  nodeMap.set(id, record);
  makeDraggable(record);
  return record;
}

function makeDraggable(record) {
  let dragging = false;
  let startX, startY, origX, origY;

  const start = (clientX, clientY) => {
    dragging = true;
    startX = clientX;
    startY = clientY;
    origX = record.x;
    origY = record.y;
    record.el.style.zIndex = 12;
  };
  const move = (clientX, clientY) => {
    if (!dragging) return;
    record.x = Math.max(0, origX + (clientX - startX));
    record.y = Math.max(0, origY + (clientY - startY));
    record.el.style.left = `${record.x}px`;
    record.el.style.top = `${record.y}px`;
    renderEdges();
  };
  const end = () => {
    if (!dragging) return;
    dragging = false;
    record.el.style.zIndex = 2;
  };

  record.el.addEventListener("pointerdown", (e) => {
    record.el.setPointerCapture(e.pointerId);
    start(e.clientX, e.clientY);
  });
  record.el.addEventListener("pointermove", (e) => move(e.clientX, e.clientY));
  record.el.addEventListener("pointerup", end);
  record.el.addEventListener("pointercancel", end);
}

function renderEdges() {
  svgLayer.querySelectorAll(".edge-group").forEach((g) => g.remove());

  for (const edge of edgesList) {
    const from = nodeMap.get(edge.from);
    const to = nodeMap.get(edge.to);
    if (!from || !to) continue;

    const fw = from.el.offsetWidth;
    const fh = from.el.offsetHeight;
    const tw = to.el.offsetWidth;
    const th = to.el.offsetHeight;

    const isVertical = Math.abs(to.y - from.y) > Math.abs(to.x - from.x);
    let x1, y1, x2, y2, pathData;

    if (isVertical) {
      x1 = from.x + fw / 2;
      y1 = from.y + fh;
      x2 = to.x + tw / 2;
      y2 = to.y;
      const dy = Math.max(24, Math.abs(y2 - y1) * 0.45);
      pathData = `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`;
    } else {
      x1 = from.x + fw;
      y1 = from.y + fh / 2;
      x2 = to.x;
      y2 = to.y + th / 2;
      const dx = Math.max(32, Math.abs(x2 - x1) * 0.45);
      pathData = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
    }

    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("class", "edge-group");

    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", pathData);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "#111111");
    path.setAttribute("stroke-width", "1.35");
    path.setAttribute("marker-end", "url(#arrow)");
    g.appendChild(path);

    if (edge.label) {
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2 - 4;
      const textBg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      const approxW = edge.label.length * 6.2 + 10;
      textBg.setAttribute("x", midX - approxW / 2);
      textBg.setAttribute("y", midY - 10);
      textBg.setAttribute("width", approxW);
      textBg.setAttribute("height", 15);
      textBg.setAttribute("fill", "#fafafa");
      g.appendChild(textBg);

      const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
      text.setAttribute("x", midX);
      text.setAttribute("y", midY);
      text.setAttribute("text-anchor", "middle");
      text.setAttribute("font-size", "10.5");
      text.setAttribute("font-family", "sans-serif");
      text.setAttribute("font-weight", "600");
      text.setAttribute("fill", "#4b5563");
      text.textContent = edge.label;
      g.appendChild(text);
    }

    svgLayer.appendChild(g);
  }
}

function layoutGraph(promptText, graph) {
  const batchId = Date.now();
  const isMobile = window.innerWidth <= 680;
  const baseX = isMobile ? 24 : 50;
  const baseY = clusterOffsetY;

  const promptNodeId = `${batchId}_prompt`;
  createNode({
    id: promptNodeId,
    type: "prompt",
    title: "Input",
    body: promptText,
    x: baseX,
    y: baseY
  });

  const nodes = graph.nodes || [];
  if (isMobile) {
    nodes.forEach((n, idx) => {
      const mappedId = `${batchId}_${n.id}`;
      createNode({
        id: mappedId,
        type: n.type,
        title: n.title,
        body: n.body,
        svg: n.svg,
        x: baseX + (idx % 2 === 0 ? 12 : 40),
        y: baseY + (idx + 1) * 165
      });
      if (idx === 0) edgesList.push({ from: promptNodeId, to: mappedId, label: "explains" });
    });
    clusterOffsetY += (nodes.length + 1) * 165 + 70;
  } else {
    const colSpacing = 280;
    const rowSpacing = 190;
    nodes.forEach((n, idx) => {
      const mappedId = `${batchId}_${n.id}`;
      const col = Math.floor(idx / 2) + 1;
      const row = idx % 2;
      createNode({
        id: mappedId,
        type: n.type,
        title: n.title,
        body: n.body,
        svg: n.svg,
        x: baseX + col * colSpacing,
        y: baseY + row * rowSpacing
      });
      if (idx === 0) edgesList.push({ from: promptNodeId, to: mappedId, label: "explains" });
    });
    clusterOffsetY += Math.max(240, Math.min(2, nodes.length) * rowSpacing + 70);
  }

  (graph.edges || []).forEach((e) => {
    edgesList.push({
      from: `${batchId}_${e.from}`,
      to: `${batchId}_${e.to}`,
      label: e.label || ""
    });
  });

  if (clusterOffsetY + 300 > stage.offsetHeight) {
    stage.style.height = `${clusterOffsetY + 500}px`;
  }

  renderEdges();
  workspace.scrollTo({ top: Math.max(0, baseY - 30), behavior: "smooth" });
}

async function visualizePrompt() {
  const promptText = promptInput.value.trim();
  if (!promptText) return;

  if (!API_KEY) {
    keyModal.style.display = "flex";
    return;
  }

  const activeModel = modelSelect.value;
  promptInput.value = "";
  if (window.innerWidth <= 680) closeKeyboardMode();
  sendBtn.disabled = true;
  statusText.textContent = "Mapping...";

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${activeModel}:generateContent?key=${encodeURIComponent(API_KEY)}`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
        generationConfig: { responseMimeType: "application/json" },
        contents: [{ role: "user", parts: [{ text: promptText }] }]
      })
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || "API request failed");

    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const cleaned = raw.replace(/```json|```/g, "").trim();
    const graph = JSON.parse(cleaned);

    layoutGraph(promptText, graph);
    statusText.textContent = "Ready";
  } catch (err) {
    statusText.textContent = "Error";
    createNode({
      id: `err_${Date.now()}`,
      type: "concept",
      title: "Error",
      body: err.message,
      x: 24,
      y: clusterOffsetY
    });
    clusterOffsetY += 160;
  } finally {
    sendBtn.disabled = false;
  }
}

sendBtn.addEventListener("click", visualizePrompt);
promptInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") visualizePrompt();
});

// Voice Input (works on both desktop mic button and mobile dock voice button)
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SpeechRecognition) {
  const recognition = new SpeechRecognition();
  recognition.lang = "en-US";
  recognition.interimResults = false;

  const startVoice = () => {
    try {
      recognition.start();
      statusText.textContent = "Listening...";
      micBtn.classList.add("listening");
      mobileVoiceBtn.classList.add("listening");
    } catch (_) {}
  };

  micBtn.addEventListener("click", startVoice);
  mobileVoiceBtn.addEventListener("click", startVoice);

  recognition.onresult = (e) => {
    promptInput.value = e.results[0][0].transcript;
    visualizePrompt();
  };
  recognition.onerror = () => {
    statusText.textContent = "Ready";
    micBtn.classList.remove("listening");
    mobileVoiceBtn.classList.remove("listening");
  };
  recognition.onend = () => {
    micBtn.classList.remove("listening");
    mobileVoiceBtn.classList.remove("listening");
    if (statusText.textContent === "Listening...") statusText.textContent = "Ready";
  };
} else {
  micBtn.style.display = "none";
  mobileVoiceBtn.style.display = "none";
}
