'use strict';

function createLoginSessionController(driver) {
  const sessions = new Map();

  const isClosed = value => {
    try {
      return typeof value?.isClosed === 'function' && value.isClosed();
    } catch {
      return true;
    }
  };

  const sessionIsClosed = session => !session?.page || !session?.context
    || isClosed(session.page) || isClosed(session.context);

  const forgetSession = (platform, session) => {
    if (sessions.get(platform) === session) sessions.delete(platform);
  };

  const closeSession = async (platform, session) => {
    forgetSession(platform, session);
    if (!sessionIsClosed(session)) await session.context.close().catch(() => {});
  };

  const inspectSession = async (platform, displayName, session) => {
    if (sessionIsClosed(session)) {
      forgetSession(platform, session);
      return { loggedIn: false, opened: false, platform, displayName };
    }
    try {
      const state = await driver.detectLoginState({ page: session.page, platform, waitMs: 900 });
      if (!state.loggedIn) return { ...state, loggedIn: false, opened: true, platform, displayName };
      await closeSession(platform, session);
      return { ...state, loggedIn: true, opened: false, platform, displayName };
    } catch (error) {
      if (sessionIsClosed(session)) {
        forgetSession(platform, session);
        return { loggedIn: false, opened: false, platform, displayName };
      }
      throw error;
    }
  };

  const open = async ({ platform, displayName, home = '' }) => {
    let session = sessions.get(platform);
    if (session && sessionIsClosed(session)) {
      forgetSession(platform, session);
      session = null;
    }

    if (!session) {
      const opened = await driver.openBrowser({ browser: 'edge', headless: false, platform, home });
      session = { context: opened.ctx, page: opened.page };
      sessions.set(platform, session);
      session.context.once?.('close', () => forgetSession(platform, session));
    }

    await session.page.bringToFront?.();
    return { ...(await inspectSession(platform, displayName, session)), home: home || '' };
  };

  const status = async ({ platform, displayName }) => {
    const session = sessions.get(platform);
    if (!session || sessionIsClosed(session)) {
      if (session) forgetSession(platform, session);
      return { loggedIn: false, opened: false, platform, displayName };
    }
    return inspectSession(platform, displayName, session);
  };

  const close = async platform => {
    const session = sessions.get(platform);
    if (session) await closeSession(platform, session);
    return { closed: Boolean(session), platform };
  };

  const hasOpenSessions = () => sessions.size > 0;

  const closeAll = async () => {
    await Promise.all([...sessions].map(([platform, session]) => closeSession(platform, session)));
  };

  return { open, status, close, hasOpenSessions, closeAll };
}

module.exports = { createLoginSessionController };
