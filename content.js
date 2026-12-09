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
      if (btn.innerText.match(/OK|Entendi|Fechar|Close/i)) {
        btn.click();
        return true;
      }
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
      const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        reject({ message: "Servidor do WhatsApp não respondeu a tempo.", path: "content.js -> Timeout Injeção" });
      }, 15000);
      pendingRequests.set(requestId, { resolve, reject, timer });
      window.postMessage({ channel: "PRO_COMMAND", requestId, number, message }, "*");
    });
  };

  // Insere texto compatível com o editor Lexical do WhatsApp Web (preserva quebras de linha e ativa o estado React)
  const insertTextIntoLexical = (box, text) => {
    box.focus();

    // Limpa qualquer resquício anterior antes de inserir
    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(box);
    sel.removeAllRanges();
    sel.addRange(range);

    // Método 1: Evento nativo de Paste (tratado diretamente pelo Lexical do WhatsApp)
    try {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData("text/plain", text);
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dataTransfer
      });
      box.dispatchEvent(pasteEvent);
    } catch (_) {}

    // Método 2: Fallback via execCommand caso o paste sintético seja bloqueado
    if (!box.textContent || box.textContent.trim().length === 0) {
      document.execCommand("insertText", false, text);
      box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    }
  };

  // Localiza o botão de envio cobrindo ícones antigos e os novos ícones WDS da Meta
  const findSendButton = () => {
    const selectors = [
      'footer button[data-testid="compose-btn-send"]',
      'footer button[aria-label="Enviar"]',
      'footer button[aria-label="Send"]'
    ];
    for (const sel of selectors) {
      const btn = document.querySelector(sel);
      if (btn) return btn;
    }
    const icon = document.querySelector(
      'footer span[data-icon="wds-ic-send-filled"], footer span[data-icon="send"]'
    );
    return icon ? icon.closest("button") : null;
  };

  // Modo Anti-Spam Visual (Simula colagem humana e disparo real na tela)
  const sendVisualText = async (number, message) => {
    try {
      const link = document.createElement("a");
      link.href = `https://web.whatsapp.com/send?phone=${number}`;
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      link.remove();

      await new Promise((r) => setTimeout(r, 2200));

      let timeout = 0;
      let textInserted = false;

      while (timeout < 24) {
        if (document.body.innerText.match(/número.*inválido|numero.*invalido|não está no whatsapp/i)) {
          clearModals();
          throw new Error("Não possui WhatsApp ativo.");
        }

        const box = document.querySelector('footer div[contenteditable="true"][role="textbox"]');
        if (box) {
          // Insere o texto apenas uma vez para evitar duplicação na caixa
          if (!textInserted || box.textContent.trim().length === 0) {
            insertTextIntoLexical(box, message);
            textInserted = true;
            await new Promise((r) => setTimeout(r, 650));
          }

          // Tentativa 1: Clique no botão de enviar (WDS ou padrão)
          const sendBtn = findSendButton();
          if (sendBtn) {
            sendBtn.click();
            await new Promise((r) => setTimeout(r, 700));
            if (box.textContent.trim().length === 0) return;
          }

          // Tentativa 2: Disparo via tecla Enter no campo focado (padrão nativo do WhatsApp Web)
          box.focus();
          box.dispatchEvent(new KeyboardEvent("keydown", {
            key: "Enter",
            code: "Enter",
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true
          }));
          await new Promise((r) => setTimeout(r, 800));

          if (box.textContent.trim().length === 0) {
            return;
          }
        }

        await new Promise((r) => setTimeout(r, 500));
        timeout++;
      }

      throw new Error("Texto inserido, mas o WhatsApp não confirmou o disparo (botão/Enter bloqueado).");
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
        chrome.runtime.sendMessage({
          type: "LOG",
          success: false,
          text: `× [${num}] Falha de Envio.`,
          loc: `Caminho: ${err.path} | Erro: ${err.message}`
        });
      }

      if (i < contacts.length - 1 && !stopCampaign) {
        let delay = parseInt(settings.delay, 10);
        if (settings.useBatch && (i + 1) % parseInt(settings.batchSize, 10) === 0) {
          const min = parseInt(settings.gapMin, 10);
          const max = parseInt(settings.gapMax, 10);
          delay = Math.floor(Math.random() * (max - min + 1)) + min;
          chrome.runtime.sendMessage({ type: "STATUS_UPDATE", msg: `Pausa tática do lote: aguardando ${delay}s...` });
        }
        await new Promise((r) => setTimeout(r, delay * 1000));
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
