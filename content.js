(() => {
  if (window.__PRO_LITE_LOADED__) return;
  window.__PRO_LITE_LOADED__ = true;

  let stopCampaign = false;
  const pendingRequests = new Map();

  const injectEngine = () => {
    if (document.getElementById("pro-lite-script")) return;
    const s = document.createElement("script");
    s.id = "pro-lite-script";
    s.src = chrome.runtime.getURL("inject.js");
    document.documentElement.appendChild(s);
  };

  const clearModals = () => {
    const dialogs = document.querySelectorAll('div[role="dialog"] button, div[data-testid="popup-controls"] button');
    for (let btn of dialogs) {
      if (btn.innerText.match(/OK|Entendi|Fechar|Close/i)) { btn.click(); return true; }
    }
    return false;
  };

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data) return;
    if (e.data.channel === "PRO_ENGINE" && e.data.action === "ERROR") {
      chrome.runtime.sendMessage({ type: "ERR_LOCATOR", error: e.data.error, path: e.data.path });
    }
    if (e.data.channel === "PRO_RESPONSE") {
      const item = pendingRequests.get(e.data.requestId);
      if (!item) return;
      clearTimeout(item.timer);
      pendingRequests.delete(e.data.requestId);
      if (e.data.ok) item.resolve();
      else item.reject({ message: e.data.error, path: e.data.path });
    }
  });

  const sendInjectedText = (number, message) => {
    return new Promise((resolve, reject) => {
      const requestId = `req_${Date.now()}`;
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        reject({ message: "Servidor do WhatsApp não respondeu.", path: "content.js -> Timeout Injeção" });
      }, 10000);
      pendingRequests.set(requestId, { resolve, reject, timer });
      window.postMessage({ channel: "PRO_COMMAND", requestId, number, message }, "*");
    });
  };

  // O Modo Anti-Spam (Fallback Visual)
  const sendVisualText = async (number, message) => {
    try {
      const targetUrl = `https://web.whatsapp.com/send?phone=${number}`;
      if (!location.href.includes(number)) {
        location.assign(targetUrl);
        await new Promise(r => setTimeout(r, 3500));
      }

      let timeout = 0;
      while (timeout < 20) {
        if (document.body.innerText.match(/número.*inválido|numero.*invalido/i)) {
          clearModals();
          throw new Error("Não possui WhatsApp ativo.");
        }
        
        let box = document.querySelector('footer div[contenteditable="true"][role="textbox"]');
        if (box) {
          box.focus();
          document.execCommand("insertText", false, message);
          box.dispatchEvent(new InputEvent("input", { bubbles: true }));
          await new Promise(r => setTimeout(r, 600));

          let sendBtn = document.querySelector('button[aria-label="Enviar"], span[data-icon="send"]')?.closest('button');
          if (sendBtn) { sendBtn.click(); await new Promise(r => setTimeout(r, 1000)); return; }
        }
        await new Promise(r => setTimeout(r, 500));
        timeout++;
      }
      throw new Error("Interface de envio não carregou a tempo.");
    } catch (err) {
      throw { message: err.message, path: "content.js -> sendVisualText" };
    }
  };

  const startQueue = async (payload) => {
    stopCampaign = false;
    const { contacts, message, settings } = payload;

    for (let i = 0; i < contacts.length; i++) {
      if (stopCampaign) {
        chrome.runtime.sendMessage({ type: "STATUS_UPDATE", msg: "Operação abortada." });
        return;
      }

      const num = contacts[i];
      const pct = ((i + 1) / contacts.length) * 100;
      chrome.runtime.sendMessage({ type: "STATUS_UPDATE", msg: `Enviando para ${num}...`, progress: pct });

      try {
        if (settings.antiSpam) await sendVisualText(num, message);
        else await sendInjectedText(num, message);
        chrome.runtime.sendMessage({ type: "LOG", success: true, text: `✓ [${num}] Mensagem entregue.` });
      } catch (err) {
        clearModals();
        chrome.runtime.sendMessage({ type: "LOG", success: false, text: `× [${num}] Falha de Envio.`, loc: `Caminho: ${err.path} | Erro: ${err.message}` });
      }

      if (i < contacts.length - 1) {
        let delay = parseInt(settings.delay);
        if (settings.useBatch && (i + 1) % parseInt(settings.batchSize) === 0) {
          delay = Math.floor(Math.random() * (parseInt(settings.gapMax) - parseInt(settings.gapMin) + 1)) + parseInt(settings.gapMin);
          chrome.runtime.sendMessage({ type: "STATUS_UPDATE", msg: `Pausa tática do lote: aguardando ${delay}s...` });
        }
        await new Promise(r => setTimeout(r, delay * 1000));
      }
    }
    chrome.runtime.sendMessage({ type: "STATUS_UPDATE", msg: "Lista concluída com sucesso!", progress: 100 });
  };

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg.action === "START") startQueue(msg.payload);
    if (msg.action === "STOP") stopCampaign = true;
  });

  injectEngine();
})();