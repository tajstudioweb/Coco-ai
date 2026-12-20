const MODEL_NAME = "gemini-4-hydrogen";
const STORAGE_KEY = "coco_gemini_key";
let API_KEY = localStorage.getItem(STORAGE_KEY) || "";

const SYSTEM_PROMPT = `You are Coco AI, a visual thinking engine.
Instead of writing a chat paragraph, break your explanation into a structured graph of connected floating boxes (nodes) and directional links (edges).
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
Keep graphs focused: 3 to 6 nodes. Use simple black-and-white SVG strokes (#111111) when drawing diagrams.`;

const workspace = document.getElementById("workspace");
const stage = document.getElementById("canvas-stage");
const svgLayer = document.getElementById("connections");
const emptyHint = document.getElementById("empty-hint");
const statusText = document.getElementById("status-text");
const promptInput = document.getElementById("prompt-input");
const sendBtn = document.getElementById("send-btn");
const micBtn = document.getElementById("mic-btn");
const clearBtn = document.getElementById("clear-btn");

const keyModal = document.getElementById("key-modal");
const keyBtn = document.getElementById("key-btn");
const closeModal = document.getElementById("close-modal");
const saveKeyBtn = document.getElementById("save-key");
const apiKeyInput = document.getElementById("api-key-input");

const nodeMap = new Map();
const edgesList = [];
let clusterOffsetY = 60;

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

keyBtn.addEventListener("click", () => {
  apiKeyInput.value = API_KEY;
  keyModal.style.display = "flex";
});
closeModal.addEventListener("click", () => { keyModal.style.display = "none"; });
saveKeyBtn.addEventListener("click", () => {
  const val = apiKeyInput.value.trim();
  API_KEY = val;
  if (val) {
    localStorage.setItem(STORAGE_KEY, val);
  } else {
    localStorage.removeItem(STORAGE_KEY);
  }
  keyModal.style.display = "none";
});

clearBtn.addEventListener("click", () => {
  stage.querySelectorAll(".node").forEach((n) => n.remove());
  nodeMap.clear();
  edgesList.length = 0;
  clusterOffsetY = 60;
  renderEdges();
  emptyHint.style.display = "block";
  statusText.textContent = "Canvas cleared";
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

  record.el.addEventListener("mousedown", (e) => {
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    origX = record.x;
    origY = record.y;
    record.el.style.zIndex = 15;
  });

  window.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    record.x = Math.max(0, origX + (e.clientX - startX));
    record.y = Math.max(0, origY + (e.clientY - startY));
    record.el.style.left = `${record.x}px`;
    record.el.style.top = `${record.y}px`;
    renderEdges();
  });

  window.addEventListener("mouseup", () => {
    if (!dragging) return;
    dragging = false;
    record.el.style.zIndex = 2;
  });
}

function renderEdges() {
  svgLayer.querySelectorAll(".edge-group").forEach((g) => g.remove());

  for (const edge of edgesList) {
    const from = nodeMap.get(edge.from);
    const to = nodeMap.get(edge.to);
    if (!from || !to) continue;

    const fw = from.el.offsetWidth;
    const fh = from.el.offsetHeight;
    const th = to.el.offsetHeight;

    const x1 = from.x + fw;
    const y1 = from.y + fh / 2;
    const x2 = to.x;
    const y2 = to.y + th / 2;

    const dx = Math.max(40, Math.abs(x2 - x1) * 0.45);
    const pathData = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    g.setAttribute("class", "edge-group");

    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", pathData);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "#111111");
    path.setAttribute("stroke-width", "1.5");
    path.setAttribute("marker-end", "url(#arrow)");
    g.appendChild(path);

    if (edge.label) {
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2 - 8;

      const textBg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      const approxW = edge.label.length * 6.5 + 12;
      textBg.setAttribute("x", midX - approxW / 2);
      textBg.setAttribute("y", midY - 11);
      textBg.setAttribute("width", approxW);
      textBg.setAttribute("height", 16);
      textBg.setAttribute("fill", "#f6f7f9");
      g.appendChild(textBg);

      const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
      text.setAttribute("x", midX);
      text.setAttribute("y", midY);
      text.setAttribute("text-anchor", "middle");
      text.setAttribute("font-size", "11");
      text.setAttribute("font-family", "sans-serif");
      text.setAttribute("font-weight", "600");
      text.setAttribute("fill", "#333840");
      text.textContent = edge.label;
      g.appendChild(text);
    }

    svgLayer.appendChild(g);
  }
}

function layoutGraph(promptText, graph) {
  const batchId = Date.now();
  const baseX = 60;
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
  const colSpacing = 310;
  const rowSpacing = 210;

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

    if (idx === 0) {
      edgesList.push({ from: promptNodeId, to: mappedId, label: "explains" });
    }
  });

  (graph.edges || []).forEach((e) => {
    edgesList.push({
      from: `${batchId}_${e.from}`,
      to: `${batchId}_${e.to}`,
      label: e.label || ""
    });
  });

  clusterOffsetY += Math.max(260, Math.min(2, nodes.length) * rowSpacing + 80);
  if (clusterOffsetY + 300 > stage.offsetHeight) {
    stage.style.height = `${clusterOffsetY + 500}px`;
  }

  renderEdges();
  workspace.scrollTo({ top: Math.max(0, baseY - 40), behavior: "smooth" });
}

async function visualizePrompt() {
  const promptText = promptInput.value.trim();
  if (!promptText) return;

  if (!API_KEY) {
    keyModal.style.display = "flex";
    return;
  }

  promptInput.value = "";
  sendBtn.disabled = true;
  statusText.textContent = "Mapping nodes...";

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_NAME}:generateContent?key=${encodeURIComponent(API_KEY)}`;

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
      x: 60,
      y: clusterOffsetY
    });
    clusterOffsetY += 180;
  } finally {
    sendBtn.disabled = false;
  }
}

sendBtn.addEventListener("click", visualizePrompt);
promptInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") visualizePrompt();
});

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SpeechRecognition) {
  const recognition = new SpeechRecognition();
  recognition.lang = "en-US";
  micBtn.addEventListener("click", () => {
    recognition.start();
    statusText.textContent = "Listening...";
  });
  recognition.onresult = (e) => {
    promptInput.value = e.results[0][0].transcript;
    visualizePrompt();
  };
  recognition.onerror = () => { statusText.textContent = "Ready"; };
} else {
  micBtn.style.display = "none";
}
