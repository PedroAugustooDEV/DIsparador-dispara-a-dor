(() => {
  if (window.__DISPARATUDO_INJECT_LOADED__) return;
  window.__DISPARATUDO_INJECT_LOADED__ = true;

  const ENGINE_CHANNEL = "PRO_ENGINE";
  const COMMAND_CHANNEL = "PRO_COMMAND";
  const RESPONSE_CHANNEL = "PRO_RESPONSE";

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const postEngine = (action, extra = {}) => {
    window.postMessage({ channel: ENGINE_CHANNEL, action, ...extra }, "*");
  };

  const getSerializedId = (id) => {
    const raw = String(id || "").trim();
    if (!raw) throw new Error("Número vazio.");
    return raw.includes("@") ? raw : `${raw.replace(/\D/g, "")}@c.us`;
  };

  const getChunk = () => {
    return (
      window.webpackChunkbuild ||
      window.webpackChunkwhatsapp_web_client ||
      window.webpackChunkwhatsapp_web_client_legacy ||
      null
    );
  };

  const safeRequire = (name) => {
    try {
      if (typeof window.require !== "function") return null;
      return window.require(name);
    } catch (_) {
      return null;
    }
  };

  const collectWebpackModules = () => {
    const chunk = getChunk();
    const modules = {};

    if (!chunk || typeof chunk.push !== "function") return modules;

    try {
      const id = `disparatudo_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      chunk.push([
        [id],
        {},
        (req) => {
          if (!req || !req.m) return;
          Object.keys(req.m).forEach((key) => {
            try {
              const mod = req(key);
              if (mod) modules[key] = mod;
            } catch (_) {}
          });
        },
      ]);
    } catch (_) {}

    return modules;
  };

  const createFinder = (modules) => {
    const list = Object.values(modules || {}).filter(Boolean);

    const findModule = (condition) => {
      for (const mod of list) {
        try {
          if (typeof condition === "string") {
            if (mod && Object.prototype.hasOwnProperty.call(mod, condition)) return mod;
            if (mod?.default && Object.prototype.hasOwnProperty.call(mod.default, condition)) return mod;
          } else if (typeof condition === "function") {
            const result = condition(mod);
            if (result) return result === true ? mod : result;
          }
        } catch (_) {}
      }
      return null;
    };

    return { findModule };
  };

  const mapStoreFromRequire = () => {
    const Store = (window.Store = window.Store || {});

    const chatCollection = safeRequire("WAWebChatCollection");
    const contactCollection = safeRequire("WAWebContactCollection");
    const businessProfile = safeRequire("WAWebBusinessProfileCollection");

    Store.Chat = Store.Chat || chatCollection?.ChatCollection;
    Store.Contact = Store.Contact || contactCollection?.ContactCollection;
    Store.BusinessProfile = Store.BusinessProfile || businessProfile?.BusinessProfileCollection;
    Store.WidFactory = Store.WidFactory || safeRequire("WAWebWidFactory");
    Store.TextMsgChatAction = Store.TextMsgChatAction || safeRequire("WAWebSendTextMsgChatAction");
    Store.SendMessage = Store.SendMessage || safeRequire("WAWebSendMsgChatAction");
    Store.FindChat = Store.FindChat || safeRequire("WAWebFindChatAction");

    return Store;
  };

  const mapStoreFromWebpack = () => {
    const Store = (window.Store = window.Store || {});
    const modules = collectWebpackModules();
    const { findModule } = createFinder(modules);

    const collections = findModule((m) => m?.default?.Chat && m?.default?.Msg ? m.default : null);
    if (collections) Object.assign(Store, collections);

    Store.Chat =
      Store.Chat ||
      findModule((m) => m?.ChatCollection ? m.ChatCollection : null) ||
      findModule((m) => m?.default?.Chat ? m.default.Chat : null);

    Store.Contact =
      Store.Contact ||
      findModule((m) => m?.ContactCollection ? m.ContactCollection : null) ||
      findModule((m) => m?.default?.Contact ? m.default.Contact : null) ||
      findModule((m) => m?.find && m?.get ? m : null);

    Store.WidFactory =
      Store.WidFactory ||
      findModule((m) => m?.createWid && m?.createWidFromWidLike ? m : null) ||
      findModule((m) => m?.createWid ? m : null);

    Store.TextMsgChatAction =
      Store.TextMsgChatAction ||
      findModule((m) => m?.sendTextMsgToChat ? m : null);

    Store.SendMessage =
      Store.SendMessage ||
      findModule((m) => m?.addAndSendMsgToChat ? m : null);

    Store.FindChat =
      Store.FindChat ||
      findModule((m) => m?.findOrCreateLatestChat ? m : null);

    Store.BusinessProfile =
      Store.BusinessProfile ||
      findModule((m) => m?._findAndParse && m?._find ? m : null);

    return Store;
  };

  const patchChatSendMessage = () => {
    const Store = window.Store || {};
    const proto = Store.Chat?.modelClass?.prototype;
    const textSender = Store.TextMsgChatAction?.sendTextMsgToChat;

    if (proto && typeof textSender === "function" && !proto.__disparatudoPatched) {
      const original = proto.sendMessage;
      proto.sendMessage = function (...args) {
        try {
          return textSender(this, ...args);
        } catch (err) {
          if (typeof original === "function") return original.apply(this, args);
          throw err;
        }
      };
      proto.__disparatudoPatched = true;
    }

    if (Store.Chat && !Store.Chat._find) {
      Store.Chat._findAndParse = Store.Chat._findAndParse || Store.BusinessProfile?._findAndParse;
      Store.Chat._find = Store.Chat._find || Store.BusinessProfile?._find;
    }
  };

  const validateStore = () => {
    const Store = window.Store || {};
    const hasChat = !!Store.Chat;
    const hasWid = !!Store.WidFactory?.createWid;
    const hasSender = !!(
      Store.TextMsgChatAction?.sendTextMsgToChat ||
      Store.SendMessage?.addAndSendMsgToChat
    );

    if (!hasChat) throw new Error("Módulo Chat não encontrado no WhatsApp Web.");
    if (!hasWid) throw new Error("Módulo WidFactory/createWid não encontrado no WhatsApp Web.");
    if (!hasSender) throw new Error("Módulo de envio de texto não encontrado no WhatsApp Web.");

    return true;
  };

  const initStore = async () => {
    window.Store = window.Store || {};

    mapStoreFromRequire();
    mapStoreFromWebpack();
    patchChatSendMessage();
    validateStore();

    window.Store.InitType = window.Store.InitType || "disparatudo_safe_mapper";
    return window.Store;
  };

  const findOrCreateChat = async (id) => {
    const Store = window.Store || {};
    const serializedId = getSerializedId(id);

    let chat = Store.Chat?.get?.(serializedId);
    if (chat) return chat;

    const wid = Store.WidFactory?.createWid?.(serializedId);
    if (!wid) throw new Error(`Não foi possível criar Wid para ${serializedId}.`);

    if (Store.Contact?.find) {
      try {
        await Store.Contact.find(wid);
      } catch (_) {}
    }

    if (Store.FindChat?.findOrCreateLatestChat) {
      try {
        const result = await Store.FindChat.findOrCreateLatestChat(wid);
        chat = result?.chat || result;
        if (chat) return chat;
      } catch (_) {}
    }

    if (Store.Chat?.find) {
      try {
        chat = await Store.Chat.find(wid);
        if (chat) return chat;
      } catch (_) {}
    }

    chat = Store.Chat?.get?.(serializedId);
    if (chat) return chat;

    return null;
  };

  const initPros = () => {
    window.PROS = window.PROS || {};

    window.PROS.findOrCreateChat = findOrCreateChat;

    window.PROS.sendMessage = async (id, message) => {
      if (!window.Store?.Chat) await initStore();

      const Store = window.Store;
      const chat = await findOrCreateChat(id);
      if (!chat) throw new Error(`Chat não encontrado para ${getSerializedId(id)}.`);

      if (typeof chat.sendMessage === "function") {
        await chat.sendMessage(message);
        return true;
      }

      if (typeof Store.TextMsgChatAction?.sendTextMsgToChat === "function") {
        await Store.TextMsgChatAction.sendTextMsgToChat(chat, message);
        return true;
      }

      const addAndSend = Store.SendMessage?.addAndSendMsgToChat;
      if (typeof addAndSend === "function") {
        const result = addAndSend(chat, { type: "chat", body: message });
        if (Array.isArray(result) && result[0]?.then) await result[0];
        else if (result?.then) await result;
        return true;
      }

      throw new Error("Nenhum método de envio compatível foi encontrado.");
    };
  };

  const waitForWhatsApp = async () => {
    for (let i = 0; i < 90; i++) {
      if (document.querySelector("#pane-side")) return true;
      await sleep(1000);
    }
    throw new Error("WhatsApp Web não carregou completamente.");
  };

  const boot = async () => {
    try {
      await waitForWhatsApp();
      await initStore();
      initPros();
      postEngine("READY");
    } catch (err) {
      postEngine("ERROR", {
        error: err?.message || String(err),
        path: "inject.js -> initStore",
      });
    }
  };

  window.addEventListener("message", async (e) => {
    if (e.source !== window || !e.data || e.data.channel !== COMMAND_CHANNEL) return;

    const { requestId, number, message } = e.data;

    try {
      if (!window.PROS?.sendMessage) {
        await initStore();
        initPros();
      }

      await window.PROS.sendMessage(number, message || "");
      window.postMessage({ channel: RESPONSE_CHANNEL, requestId, ok: true }, "*");
    } catch (err) {
      window.postMessage(
        {
          channel: RESPONSE_CHANNEL,
          requestId,
          ok: false,
          error: err?.message || String(err),
          path: "inject.js -> PROS.sendMessage",
        },
        "*"
      );
    }
  });

  boot();
})();
