(() => {
  const safeRequire = (modName) => {
    try {
      return window.require ? window.require(modName) : null;
    } catch (_) {
      return null;
    }
  };

  const initStore = () => {
    return new Promise((resolve, reject) => {
      try {
        window.Store = {};

        // 1. Rota Moderna (WAWeb Modules - Padrão atual do WhatsApp Web)
        if (window.require) {
          window.Store.Chat = safeRequire("WAWebChatCollection")?.ChatCollection;
          window.Store.Contact = safeRequire("WAWebContactCollection")?.ContactCollection;
          window.Store.SendMessage = safeRequire("WAWebSendMsgChatAction")?.addAndSendMsgToChat;
          window.Store.WidFactory = safeRequire("WAWebWidFactory");
          window.Store.FindChat = safeRequire("WAWebFindChatAction");
          window.Store.QueryExists = safeRequire("WAWebQueryExistsJob");
          window.Store.Cmd = safeRequire("WAWebCmd")?.Cmd;
        }

        // 2. Rota de Fallback (Webpack Chunk, caso window.require não exponha algum módulo)
        if (!window.Store.Chat || !window.Store.SendMessage || !window.Store.WidFactory) {
          const chunk = window.webpackChunkbuild || window.webpackChunkwhatsapp_web_client;
          if (chunk) {
            const id = Math.random().toString(36).substring(7);
            chunk.push([
              [id], {}, (i) => {
                Object.keys(i.m).forEach((key) => {
                  try {
                    const mod = i(key);
                    if (!mod) return;
                    if (!window.Store.Chat && mod.default?.Chat) window.Store.Chat = mod.default.Chat;
                    if (!window.Store.SendMessage && mod.addAndSendMsgToChat) window.Store.SendMessage = mod.addAndSendMsgToChat;
                    if (!window.Store.FindChat && mod.findOrCreateLatestChat) window.Store.FindChat = mod;
                    if (!window.Store.WidFactory && mod.createWid) window.Store.WidFactory = mod;
                    if (!window.Store.Contact && mod.default?.Contact) window.Store.Contact = mod.default.Contact;
                  } catch (_) {}
                });
              }
            ]);
          }
        }

        if (window.Store.Chat && window.Store.SendMessage && window.Store.WidFactory) {
          resolve();
        } else {
          reject(new Error(`Módulos ausentes -> Chat:${!!window.Store.Chat} | Send:${!!window.Store.SendMessage} | Wid:${!!window.Store.WidFactory}`));
        }
      } catch (err) {
        reject(err);
      }
    });
  };

  const initPros = () => {
    window.PROS = {};
    window.PROS.sendMessage = async (id, message) => {
      const wid = window.Store.WidFactory.createWid(id);

      // Passo 1: Consultar o servidor da Meta para validar o número e baixar o LID
      if (window.Store.QueryExists?.queryWidExists) {
        const existsRes = await window.Store.QueryExists.queryWidExists(wid).catch(() => null);
        if (existsRes && existsRes.wid === null) {
          throw new Error("Número não possui conta ativa no WhatsApp.");
        }
      }

      // Passo 2: Sincronizar o contato na coleção local
      if (window.Store.Contact?.find) {
        await window.Store.Contact.find(wid).catch(() => null);
      }

      // Passo 3: Localizar ou criar o objeto de conversa
      let chat = window.Store.Chat.get(wid) || window.Store.Chat.get(id);
      if (!chat && window.Store.FindChat?.findOrCreateLatestChat) {
        const res = await window.Store.FindChat.findOrCreateLatestChat(wid);
        chat = res?.chat || res;
      }

      if (!chat) {
        throw new Error("Não foi possível criar a sessão de chat para este número.");
      }

      // Passo 4: Hidratar o chat via Cmd (garante que o LID e as chaves estejam prontos)
      if (window.Store.Cmd?.openChatBottom) {
        await window.Store.Cmd.openChatBottom(chat).catch(() => null);
        await new Promise((r) => setTimeout(r, 400));
      }

      // Passo 5: Disparo do texto
      await window.Store.SendMessage(chat, { type: "chat", body: message });
    };
  };

  let attempts = 0;
  const checkReady = setInterval(() => {
    if (document.querySelector("#pane-side")) {
      initStore()
        .then(() => {
          clearInterval(checkReady);
          initPros();
          window.postMessage({ channel: "PRO_ENGINE", action: "READY" }, "*");
        })
        .catch((err) => {
          attempts++;
          if (attempts >= 10) {
            clearInterval(checkReady);
            window.postMessage({ channel: "PRO_ENGINE", action: "ERROR", error: err.message, path: "inject.js -> initStore" }, "*");
          }
        });
    }
  }, 1000);

  window.addEventListener("message", async (e) => {
    if (e.source !== window || !e.data || e.data.channel !== "PRO_COMMAND") return;
    const { requestId, number, message } = e.data;

    try {
      if (!window.PROS?.sendMessage) {
        throw new Error("Motor PROS ainda não inicializado. Dê F5 no WhatsApp Web.");
      }
      const formattedNumber = number.includes("@") ? number : `${number}@c.us`;
      await window.PROS.sendMessage(formattedNumber, message);
      window.postMessage({ channel: "PRO_RESPONSE", requestId, ok: true }, "*");
    } catch (err) {
      window.postMessage({ channel: "PRO_RESPONSE", requestId, ok: false, error: err.message, path: "inject.js -> PROS.sendMessage" }, "*");
    }
  });
})();
