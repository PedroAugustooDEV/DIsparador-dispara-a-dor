let contacts = [];
const $ = id => document.getElementById(id);
const fields = ["message", "delayValue", "batchSize", "batchGapMin", "batchGapMax", "useBatch", "antiSpam"];

function formatNumber(raw) {
  let num = String(raw).replace(/\D/g, "");
  if (!num) return null;
  if (num.length === 10 || num.length === 11) return "55" + num;
  if (num.length >= 12) return num;
  return null;
}

function render() {
  $("chipsWrapper").innerHTML = "";
  contacts.forEach((num, i) => {
    const chip = document.createElement("div");
    chip.className = "chip";

    const label = document.createElement("span");
    label.textContent = num;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "✕";
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      contacts.splice(i, 1);
      render();
      save();
    });

    chip.appendChild(label);
    chip.appendChild(btn);
    $("chipsWrapper").appendChild(chip);
  });
  $("count").textContent = contacts.length;
}

$("chipBox").addEventListener("click", () => $("chipInput").focus());

const processInput = (text) => {
  const segments = text.split(/[\n,;]+/);
  segments.forEach(seg => {
    const valid = formatNumber(seg);
    if (valid && !contacts.includes(valid)) contacts.push(valid);
  });
  render();
  save();
};

$("chipInput").addEventListener("keydown", e => {
  if (["Enter", ",", ";"].includes(e.key)) {
    e.preventDefault();
    processInput(e.target.value);
    e.target.value = "";
  }
});

$("chipInput").addEventListener("paste", e => {
  e.preventDefault();
  const clipboardData = e.clipboardData || window.clipboardData;
  const pastedData = clipboardData.getData("text/plain") || clipboardData.getData("text");
  processInput(pastedData);
  e.target.value = "";
});

$("clearBtn").addEventListener("click", () => {
  contacts = [];
  render();
  save();
  $("logBox").innerHTML = "";
});

function save() {
  const state = { contacts };
  fields.forEach(f => state[f] = $(f).type === "checkbox" ? $(f).checked : $(f).value);
  chrome.storage.local.set({ proOperacionalState: state });
}

chrome.storage.local.get(["proOperacionalState"], res => {
  if (!res.proOperacionalState) return;
  contacts = res.proOperacionalState.contacts || [];
  fields.forEach(f => {
    if (res.proOperacionalState[f] !== undefined) {
      if ($(f).type === "checkbox") $(f).checked = res.proOperacionalState[f];
      else $(f).value = res.proOperacionalState[f];
    }
  });
  render();
  checkRisk();
});

function checkRisk() {
  const delay = parseInt($("delayValue").value, 10);
  const m = $("riskMeter"), l = $("riskLevel");
  m.style.borderLeftColor = delay < 5 ? "var(--red)" : delay < 8 ? "var(--amber)" : "var(--green)";
  l.textContent = delay < 5 ? "🔴 ALTO" : delay < 8 ? "🟡 MÉDIO" : "🟢 SEGURO";
}

fields.forEach(f => $(f).addEventListener("input", () => { save(); checkRisk(); }));

$("startBtn").addEventListener("click", async () => {
  if (!contacts.length) return alert("Adicione leads primeiro.");
  if (!$("message").value.trim()) return alert("Digite a mensagem de qualificação.");
  $("startBtn").disabled = true;
  $("stopBtn").disabled = false;
  $("logBox").innerHTML = "";
  $("pBar").style.width = "0%";

  let tabs = await chrome.tabs.query({ url: "https://web.whatsapp.com/*" });
  if (!tabs.length) tabs = [await chrome.tabs.create({ url: "https://web.whatsapp.com/" })];

  chrome.tabs.sendMessage(tabs[0].id, {
    action: "START",
    payload: {
      contacts,
      message: $("message").value,
      settings: {
        delay: $("delayValue").value,
        useBatch: $("useBatch").checked,
        batchSize: $("batchSize").value,
        gapMin: $("batchGapMin").value,
        gapMax: $("batchGapMax").value,
        antiSpam: $("antiSpam").checked
      }
    }
  });
});

$("stopBtn").addEventListener("click", async () => {
  const tabs = await chrome.tabs.query({ url: "https://web.whatsapp.com/*" });
  if (tabs.length) chrome.tabs.sendMessage(tabs[0].id, { action: "STOP" });
  $("startBtn").disabled = false;
  $("stopBtn").disabled = true;
});

$("popoutBtn").addEventListener("click", () => {
  chrome.windows.create({ url: "popup.html?window=true", type: "popup", width: 850, height: 600 }, () => window.close());
});

if (new URLSearchParams(location.search).get("window") === "true") {
  document.body.classList.add("window-mode");
  $("popoutBtn").style.display = "none";
}

chrome.runtime.onMessage.addListener(msg => {
  if (msg.type === "STATUS_UPDATE") {
    $("statusText").textContent = msg.msg;
    if (msg.progress !== undefined) $("pBar").style.width = `${msg.progress}%`;
    if (msg.progress === 100) {
      $("startBtn").disabled = false;
      $("stopBtn").disabled = true;
    }
  }
  if (msg.type === "LOG") {
    const div = document.createElement("div");
    div.className = msg.success ? "log-ok" : "log-err";
    div.innerHTML = msg.text + (msg.loc ? `<span class="err-loc">${msg.loc}</span>` : "");
    $("logBox").prepend(div);
  }
  if (msg.type === "ERR_LOCATOR") {
    const div = document.createElement("div");
    div.className = "log-err";
    div.innerHTML = `🚨 <strong>FALHA DO SERVIDOR</strong><span class="err-loc">Path: ${msg.path}<br>Erro: ${msg.error}</span>`;
    $("logBox").prepend(div);
  }
});
