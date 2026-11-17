import { create } from 'zustand'

const SESSION_KEY = 'samindra_session'
const OWNER_AUTOLOGIN_KEY = 'samindra_owner_autologin'
const LAST_ACTIVITY_KEY = 'samindra_last_activity'

export const useAuthStore = create((set, get) => ({
  user: null,
  isLoading: true,
  session: null,
  ownerAutologin: null,

  setUser: (user) => set({ user }),

  logout: () => {
    // Drop the main-process capability actor too — a signed-out renderer must
    // not leave privileged ops open until the next login.
    try { window.api?.auth?.logout?.()?.catch?.(() => {}) } catch (_) {}
    localStorage.removeItem(SESSION_KEY)
    localStorage.removeItem(OWNER_AUTOLOGIN_KEY)
    localStorage.removeItem(LAST_ACTIVITY_KEY)
    set({ user: null, session: null, ownerAutologin: null })
  },

  setLoading: (isLoading) => set({ isLoading }),

  // ── Per-user permissions ──────────────────────────────────────────────
  // session.user.perms = resolved map { key: 0|1|2 } stamped by auth at
  // login. can() is UI-gating only — the main process re-resolves from the
  // DB on every guarded call, so a stale map can never widen real access.
  permOf: (key) => {
    const u = get().session?.user
    if (!u) return 0
    if (u.role === 'owner') return 1 // owner can never lock themselves out
    const v = u.perms?.[key]
    return (v === 1 || v === 2) ? v : 0
  },
  can: (key) => get().permOf(key) !== 0,
  // 2 = allowed but owner-PIN required — callers show the PIN dialog.
  needsPin: (key) => get().permOf(key) === 2,

  // Pull the live perm map from main (fresh login rows + sessions saved
  // before the column existed get hydrated here). Called once at boot and
  // after the owner edits the signed-in user's access.
  refreshPerms: async () => {
    const { session } = get()
    if (!session?.user) return
    try {
      const res = await window.api?.auth?.getMyPerms?.()
      if (!res?.success || !res.perms) return
      const updated = {
        ...session,
        user: { ...session.user, perms: res.perms },
      }
      localStorage.setItem(SESSION_KEY, JSON.stringify(updated))
      set({ session: updated })
    } catch (_) { /* offline/old build — keep whatever the session has */ }
  },

  saveSession: (user, restaurantName, timeoutHours = 12) => {
    const loginTime = Date.now()
    const expiresAt = loginTime + (timeoutHours * 60 * 60 * 1000)
    const session = {
      user,
      restaurantName,
      loginTime,
      expiresAt
    }
    localStorage.setItem(SESSION_KEY, JSON.stringify(session))
    set({ session })
  },

  loadSession: () => {
    try {
      const saved = localStorage.getItem(SESSION_KEY)
      if (!saved) return null
      const session = JSON.parse(saved)
      const now = Date.now()
      if (now > session.expiresAt) {
        localStorage.removeItem(SESSION_KEY)
        return null
      }
      set({ session })
      // Always re-resolve in the background — the map is stamped at login,
      // so an owner's grant made while this session was asleep would stay
      // invisible until the next login without this.
      get().refreshPerms()
      return session
    } catch (e) {
      localStorage.removeItem(SESSION_KEY)
      return null
    }
  },

  refreshSession: (timeoutHours = 12) => {
    const { session } = get()
    if (!session) return
    const loginTime = Date.now()
    const expiresAt = loginTime + (timeoutHours * 60 * 60 * 1000)
    const updated = { ...session, loginTime, expiresAt }
    localStorage.setItem(SESSION_KEY, JSON.stringify(updated))
    set({ session: updated })
  },

  isSessionValid: () => {
    const { session } = get()
    if (!session) return false
    return Date.now() <= session.expiresAt
  },

  // Owner auto-login methods
  saveOwnerAutologin: (user, timeoutHours = 12) => {
    if (user.role !== 'owner') return
    const loginTime = Date.now()
    const expiresAt = loginTime + (timeoutHours * 60 * 60 * 1000)
    const ownerToken = {
      userId: user.id,
      role: user.role,
      loginTime,
      expiresAt
    }
    localStorage.setItem(OWNER_AUTOLOGIN_KEY, JSON.stringify(ownerToken))
    localStorage.setItem(LAST_ACTIVITY_KEY, loginTime.toString())
    set({ ownerAutologin: ownerToken })
  },

  loadOwnerAutologin: () => {
    try {
      const saved = localStorage.getItem(OWNER_AUTOLOGIN_KEY)
      if (!saved) return null
      const token = JSON.parse(saved)
      const now = Date.now()
      
      // Check if token is expired
      if (now > token.expiresAt) {
        localStorage.removeItem(OWNER_AUTOLOGIN_KEY)
        localStorage.removeItem(LAST_ACTIVITY_KEY)
        return null
      }

      // Check last activity against session timeout
      const lastActivity = parseInt(localStorage.getItem(LAST_ACTIVITY_KEY) || '0')
      const timeoutMs = (token.expiresAt - token.loginTime)
      if (now - lastActivity > timeoutMs) {
        localStorage.removeItem(OWNER_AUTOLOGIN_KEY)
        localStorage.removeItem(LAST_ACTIVITY_KEY)
        return null
      }

      set({ ownerAutologin: token })
      return token
    } catch (e) {
      localStorage.removeItem(OWNER_AUTOLOGIN_KEY)
      localStorage.removeItem(LAST_ACTIVITY_KEY)
      return null
    }
  },

  refreshOwnerAutologin: (timeoutHours = 12) => {
    const { ownerAutologin } = get()
    if (!ownerAutologin) return
    const loginTime = Date.now()
    const expiresAt = loginTime + (timeoutHours * 60 * 60 * 1000)
    const updated = { ...ownerAutologin, loginTime, expiresAt }
    localStorage.setItem(OWNER_AUTOLOGIN_KEY, JSON.stringify(updated))
    localStorage.setItem(LAST_ACTIVITY_KEY, loginTime.toString())
    set({ ownerAutologin: updated })
  },

  updateLastActivity: () => {
    const now = Date.now()
    localStorage.setItem(LAST_ACTIVITY_KEY, now.toString())
  },

  isOwnerAutologinValid: () => {
    const { ownerAutologin } = get()
    if (!ownerAutologin) return false
    return Date.now() <= ownerAutologin.expiresAt
  },

  clearOwnerAutologin: () => {
    localStorage.removeItem(OWNER_AUTOLOGIN_KEY)
    localStorage.removeItem(LAST_ACTIVITY_KEY)
    set({ ownerAutologin: null })
  },
}))
