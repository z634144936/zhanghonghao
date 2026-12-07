const { cloud } = require('../../utils/cloud')

Page({
    data: {
        authState: 'checking',
        user: null,
        familyCode: '',
    },

    async onShow() {
        this.setData({ authState: 'checking' })
        const session = await getApp().currentSession()
        if (!session) {
            getApp().resetSession()
            this.setData({ authState: 'signed-out' })
            return
        }
        const user = {
            name: session.user && session.user.name || '家人',
            phone: session.user && session.user.phone || '',
        }
        this.setData({ authState: 'signed-in', user, familyCode: this.makeFamilyCode(session.user && session.user.id), bindCode: '' })
    },

    /* 生成6位登录码：把登录凭证存到云端，老人端输这6位数字即可继承登录（无需短信/无需粘贴长码） */
    async makeBindCode() {
        const session = await getApp().currentSession()
        if (!session || !session.accessToken || !session.refreshToken) {
            wx.showToast({ title: '登录态已过期，请重新登录', icon: 'none' }); return
        }
        wx.showLoading({ title: '生成中…' })
        try {
            // 6位随机数字码
            const code = String(Math.floor(Math.random() * 1000000)).padStart(6, '0')
            const payload = { a: session.accessToken, r: session.refreshToken, e: session.expiresAt, u: session.user }
            // 存到云端（服务端函数校验登录态，7天有效，一次性消费）
            const r = await cloud.database.rpc('ns_bind_create', { p_code: code, p_payload: payload })
            wx.hideLoading()
            if (r && r.error) throw r.error
            this.setData({ bindCode: code })
            wx.setClipboardData({ data: code, success: () => wx.showToast({ title: '已复制，念给老人输入', icon: 'success' }) })
        } catch (e) {
            wx.hideLoading()
            wx.showToast({ title: '生成失败：' + ((e && e.message) || '请重试'), icon: 'none' })
        }
    },
    /* 小程序无 btoa，手写 UTF-8 安全的 base64url */
    _b64(str) {
        const bytes = []
        const utf8 = encodeURIComponent(str).replace(/%([0-9A-F]{2})/g, (_, p1) => String.fromCharCode(parseInt(p1, 16)))
        for (let i = 0; i < utf8.length; i++) bytes.push(utf8.charCodeAt(i))
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
        let out = ''
        for (let i = 0; i < bytes.length; i += 3) {
            const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2]
            out += chars[a >> 2]
            out += chars[((a & 3) << 4) | ((b || 0) >> 4)]
            out += b === undefined ? '=' : chars[((b & 15) << 2) | ((c || 0) >> 6)]
            out += c === undefined ? '=' : chars[c & 63]
        }
        return out.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    },

    /* 与长辈端 sync.js 的 familyCode 算法一致 */
    makeFamilyCode(uid) {
        let h = 0, s = String(uid || 'nuan')
        for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
        return String(h % 1000000).padStart(6, '0')
    },

    async logout() {
        const confirmed = await new Promise(resolve => {
            wx.showModal({
                title: '退出登录', content: '确定退出吗？退出后将看不到家里老人的动态。',
                success: (res) => resolve(!!res.confirm),
                fail: () => resolve(false),
            })
        })
        if (!confirmed) return
        try { await cloud.auth.signOut() } catch (e) {}
        getApp().resetSession()
        this.setData({ authState: 'signed-out', user: null, familyCode: '' })
        wx.showToast({ title: '已退出', icon: 'success' })
    },

    onSignedIn() { getApp().resetSession(); this.onShow() },
})
