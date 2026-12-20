const STORAGE_KEY = "coco_gemini_key";
const MODEL_STORAGE_KEY = "coco_gemini_model";
let API_KEY = localStorage.getItem(STORAGE_KEY) || "";

const ALLOWED_MODELS = ["gemini-3.5-flash-lite", "gemini-4-hydrogen"];
const modelSelect = document.getElementById("model-select");
const savedModel = localStorage.getItem(MODEL_STORAGE_KEY);
if (savedModel && ALLOWED_MODELS.includes(savedModel)) {
  modelSelect.value = savedModel;
} else {
  modelSelect.value = "gemini-3.5-flash-lite";
  localStorage.setItem(MODEL_STORAGE_KEY, "gemini-3.5-flash-lite");
}
modelSelect.addEventListener("change", () => {
  localStorage.setItem(MODEL_STORAGE_KEY, modelSelect.value);
});

const SYSTEM_PROMPT = `You are Coco AI, a visual thinking engine.
Break your explanation into a sequence of connected segments (nodes) and directional links (edges).
Do NOT invent image URLs. To attach a real sourced image, provide "image_query" (a 2-5 word Wikimedia Commons / Wikipedia subject query).
Return ONLY valid JSON matching this schema:
{
  "nodes": [
    {
      "id": "n1",
      "type": "concept" | "action" | "result" | "diagram",
      "title": "Short heading (2-5 words)",
      "body": "Concise explanation (1-2 sentences max).",
      "image_query": "Optional subject for sourced photo/diagram, or null",
      "svg": "Optional simple black-and-white inline <svg viewBox='0 0 180 100'>...</svg> diagram if helpful, otherwise null"
    }
  ],
  "edges": [
    {
      "from": "n1",
      "to": "n2",
      "label": "Short verb phrase like 'leads to', 'causes'"
    }
  ]
}
Keep graphs focused: 3 to 6 nodes.`;

const workspace = document.getElementById("workspace");
const stage = document.getElementById("canvas-stage");
const svgLayer = document.getElementById("connections");
const emptyHint = document.getElementById("empty-hint");
const statusText = document.getElementById("status-pill");
const promptInput = document.getElementById("prompt-input");
const keyboardBtn = document.getElementById("keyboard-btn");
const micBtn = document.getElementById("mic-btn");
const sendBtn = document.getElementById("send-btn");
const clearBtn = document.getElementById("clear-btn");

const keyModal = document.getElementById("key-modal");
const keyBtn = document.getElementById("key-btn");
const closeModal = document.getElementById("close-modal");
const saveKeyBtn = document.getElementById("save-key");
const apiKeyInput = document.getElementById("api-key-input");

const nodeMap = new Map();
const edgesList = [];
let clusterOffsetY = 50;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

// Fetch a real sourced image from Wikimedia Commons API (no AI image generation)
async function fetchSourcedImage(query) {
  if (!query || typeof query !== "string") return null;
  try {
    const params = new URLSearchParams({
      action: "query",
      generator: "search",
      gsrsearch: query,
      gsrnamespace: "6", // File namespace
      gsrlimit: "3",
      prop: "imageinfo",
      iiprop: "url|extmetadata",
      iiurlwidth: "400",
      format: "json",
      origin: "*"
    });
    const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`);
    if (!res.ok) return null;
    const data = await res.json();
    const pages = Object.values(data?.query?.pages || {});
    for (const page of pages) {
      const info = page?.imageinfo?.[0];
      const url = info?.thumburl || info?.url;
      if (url && !/\.svg$/i.test(url)) {
        const descUrl = info?.descriptionurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title)}`;
        return { url, sourceLabel: "Wikimedia", sourceUrl: descUrl };
      }
    }
    return null;
  } catch (_) {
    return null;
  }
}

keyboardBtn.addEventListener("click", () => {
  promptInput.focus();
  promptInput.scrollIntoView({ behavior: "smooth", block: "nearest" });
});

keyBtn.addEventListener("click", () => {
  apiKeyInput.value = API_KEY;
  keyModal.style.display = "flex";
  setTimeout(() => apiKeyInput.focus(), 50);
});
closeModal.addEventListener("click", () => { keyModal.style.display = "none"; });
saveKeyBtn.addEventListener("click", () => {
  const val = apiKeyInput.value.trim();
  API_KEY = val;
  if (val) localStorage.setItem(STORAGE_KEY, val);
  else localStorage.removeItem(STORAGE_KEY);
  keyModal.style.display = "none";
  statusText.textContent = val ? "Key saved" : "Key cleared";
});

clearBtn.addEventListener("click", () => {
  stage.querySelectorAll(".node").forEach((n) => n.remove());
  nodeMap.clear();
  edgesList.length = 0;
  clusterOffsetY = 50;
  renderEdges(false);
  emptyHint.style.display = "block";
  statusText.textContent = "Cleared";
});

function createNode({ id, type, title, body, media, svg, x, y }) {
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

  if (media && media.url) {
    const mediaBox = document.createElement("div");
    mediaBox.className = "node-media";
    const img = document.createElement("img");
    img.src = media.url;
    img.alt = title || "Sourced image";
    img.loading = "lazy";
    img.onerror = () => mediaBox.remove();
    mediaBox.appendChild(img);

    const srcBar = document.createElement("div");
    srcBar.className = "node-source";
    const label = document.createElement("span");
    label.textContent = `Source: ${media.sourceLabel}`;
    const link = document.createElement("a");
    link.href = media.sourceUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Verify";
    srcBar.appendChild(label);
    srcBar.appendChild(link);
    mediaBox.appendChild(srcBar);
    el.appendChild(mediaBox);
  }

  const safeSvg = sanitizeSvg(svg);
  if (safeSvg) {
    const drawBox = document.createElement("div");
    drawBox.className = "node-drawing";
    drawBox.appendChild(document.importNode(safeSvg, true));
    el.appendChild(drawBox);
  }

  stage.appendChild(el);
  requestAnimationFrame(() => el.classList.add("visible"));

  const record = { id, el, x, y };
  nodeMap.set(id, record);
  makeDraggable(record);
  return record;
}

function makeDraggable(record) {
  let dragging = false;
  let startX, startY, origX, origY;

  record.el.addEventListener("pointerdown", (e) => {
    if (e.target.tagName === "A") return;
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    origX = record.x;
    origY = record.y;
    record.el.setPointerCapture(e.pointerId);
    record.el.style.zIndex = 12;
  });
  record.el.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    record.x = Math.max(0, origX + (e.clientX - startX));
    record.y = Math.max(0, origY + (e.clientY - startY));
    record.el.style.left = `${record.x}px`;
    record.el.style.top = `${record.y}px`;
    renderEdges(true);
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    record.el.style.zIndex = 2;
  };
  record.el.addEventListener("pointerup", end);
  record.el.addEventListener("pointercancel", end);
}

function renderEdges(immediate = false) {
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
    path.setAttribute("class", immediate ? "edge-path drawn" : "edge-path");
    g.appendChild(path);

    if (edge.label) {
      const lg = document.createElementNS("http://www.w3.org/2000/svg", "g");
      lg.setAttribute("class", immediate ? "edge-label-group drawn" : "edge-label-group");
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2 - 4;
      const textBg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      const approxW = edge.label.length * 6.2 + 10;
      textBg.setAttribute("x", midX - approxW / 2);
      textBg.setAttribute("y", midY - 10);
      textBg.setAttribute("width", approxW);
      textBg.setAttribute("height", 15);
      textBg.setAttribute("fill", "#fafafa");
      lg.appendChild(textBg);

      const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
      text.setAttribute("x", midX);
      text.setAttribute("y", midY);
      text.setAttribute("text-anchor", "middle");
      text.setAttribute("font-size", "10.5");
      text.setAttribute("font-family", "sans-serif");
      text.setAttribute("font-weight", "600");
      text.setAttribute("fill", "#4b5563");
      text.textContent = edge.label;
      lg.appendChild(text);
      g.appendChild(lg);
    }

    svgLayer.appendChild(g);
    if (!immediate) {
      requestAnimationFrame(() => {
        path.classList.add("drawn");
        const lg = g.querySelector(".edge-label-group");
        if (lg) lg.classList.add("drawn");
      });
    }
  }
}

async function animateGraph(promptText, graph) {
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
  const edges = graph.edges || [];
  const idMap = new Map();

  // Fetch sourced images in parallel before animating segments in
  const mediaList = await Promise.all(nodes.map((n) => fetchSourcedImage(n.image_query)));

  const positions = nodes.map((n, idx) => {
    const mappedId = `${batchId}_${n.id}`;
    idMap.set(n.id, mappedId);
    if (isMobile) {
      return {
        mappedId,
        x: baseX + (idx % 2 === 0 ? 10 : 34),
        y: baseY + (idx + 1) * 235
      };
    }
    const col = Math.floor(idx / 2) + 1;
    const row = idx % 2;
    return {
      mappedId,
      x: baseX + col * 290,
      y: baseY + row * 255
    };
  });

  const maxBottom = positions.reduce((acc, p) => Math.max(acc, p.y + 260), baseY + 260);
  clusterOffsetY = maxBottom + 70;
  if (clusterOffsetY + 300 > stage.offsetHeight) {
    stage.style.height = `${clusterOffsetY + 500}px`;
  }

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const pos = positions[i];
    statusText.textContent = `Segment ${i + 1}/${nodes.length}`;

    createNode({
      id: pos.mappedId,
      type: n.type,
      title: n.title,
      body: n.body,
      media: mediaList[i],
      svg: n.svg,
      x: pos.x,
      y: pos.y
    });

    if (i === 0) {
      edgesList.push({ from: promptNodeId, to: pos.mappedId, label: "explains" });
    }

    // Draw any edges whose target is now visible
    const visibleIds = new Set([promptNodeId, ...positions.slice(0, i + 1).map((p) => p.mappedId)]);
    for (const e of edges) {
      const fromId = idMap.get(e.from);
      const toId = idMap.get(e.to);
      if (!fromId || !toId) continue;
      if (visibleIds.has(fromId) && visibleIds.has(toId)) {
        const exists = edgesList.some((x) => x.from === fromId && x.to === toId);
        if (!exists) edgesList.push({ from: fromId, to: toId, label: e.label || "" });
      }
    }

    renderEdges(false);
    workspace.scrollTo({ top: Math.max(0, pos.y - 60), behavior: "smooth" });
    await sleep(420);
  }
}

async function callModel(modelName, promptText) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(API_KEY)}`;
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
  if (!res.ok) {
    const err = new Error(data.error?.message || "API request failed");
    err.status = res.status;
    throw err;
  }
  return data;
}

async function visualizePrompt() {
  const promptText = promptInput.value.trim();
  if (!promptText) {
    promptInput.focus();
    return;
  }

  if (!API_KEY) {
    keyModal.style.display = "flex";
    return;
  }

  const activeModel = modelSelect.value;
  promptInput.value = "";
  sendBtn.disabled = true;
  statusText.textContent = "Mapping...";

  try {
    let data;
    try {
      data = await callModel(activeModel, promptText);
    } catch (err) {
      const fallback = ALLOWED_MODELS.find((m) => m !== activeModel);
      if (fallback && (err.status === 404 || err.status === 400 || /no longer available/i.test(err.message))) {
        statusText.textContent = "Retrying...";
        data = await callModel(fallback, promptText);
        modelSelect.value = fallback;
        localStorage.setItem(MODEL_STORAGE_KEY, fallback);
      } else {
        throw err;
      }
    }

    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const cleaned = raw.replace(/```json|```/g, "").trim();
    const graph = JSON.parse(cleaned);

    await animateGraph(promptText, graph);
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
    renderEdges(true);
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
  recognition.interimResults = false;

  micBtn.addEventListener("click", () => {
    try {
      recognition.start();
      statusText.textContent = "Listening...";
      micBtn.classList.add("listening");
    } catch (_) {}
  });

  recognition.onresult = (e) => {
    promptInput.value = e.results[0][0].transcript;
    visualizePrompt();
  };
  recognition.onerror = () => {
    statusText.textContent = "Ready";
    micBtn.classList.remove("listening");
  };
  recognition.onend = () => {
    micBtn.classList.remove("listening");
    if (statusText.textContent === "Listening...") statusText.textContent = "Ready";
  };
} else {
  micBtn.style.opacity = "0.5";
  micBtn.title = "Voice input not supported in this browser";
}
