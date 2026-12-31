const { cloud, chatLoad, chatAppend, mutate } = require('../../utils/family-store')
const { nowTime, msgId } = require('../../utils/util')

/* v84：与长辈端 APK 完全对称的匿名 RPC 消息通道。
   - 发送：chatAppend(ns_chat_append) 单条追加，不依赖登录 token、不做整包 upsert
     （整包写 4MB data URL 会失败/超时，还会覆盖另一端刚发的消息）。
   - 读取：chatLoad(ns_chat_load) 与 APK 的 pullChat() 同源。
   - 媒体：压缩后转 base64 data URL 内联；APK 端已统一转成 H.264/AAC MP4，
     写入 wx.env.USER_DATA_PATH 后 <video> 在 iOS/Android 都能播。 */
const MAX_INLINE = 4 * 1024 * 1024

function abToBase64(ab) {
    const bytes = new Uint8Array(ab)
    let bin = ''
    const chunk = 0x8000
    for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
    }
    return typeof btoa === 'function' ? btoa(bin) : wx.arrayBufferToBase64(ab)
}

/* 只保留最新一条内联视频/图片用于展示，更早的替换为占位文字，
   避免一次拉取多条大 data URL 撑爆小程序内存（云端记录不受影响） */
function trimOldMedia(chat) {
    let lastV = -1, lastI = -1
    chat.forEach((m, i) => {
        if (m && m.type === 'video' && typeof m.video === 'string' && m.video.indexOf('data:video/') === 0) lastV = i
        if (m && typeof m.image === 'string' && m.image.indexOf('data:image/') === 0) lastI = i
    })
    return chat.map((m, i) => {
        if (!m) return m
        const x = Object.assign({}, m)
        if (x.type === 'video' && typeof x.video === 'string' && x.video.indexOf('data:video/') === 0 && i !== lastV) x.video = '[视频]'
        if (typeof x.image === 'string' && x.image.indexOf('data:image/') === 0 && i !== lastI) x.image = '[照片]'
        return x
    })
}

function compressVideo(src) {
    return new Promise(resolve => {
        if (typeof wx.compressVideo !== 'function') { resolve(src); return }
        wx.compressVideo({
            src, quality: 'low',
            success: res => resolve((res && res.tempFilePath) || src),
            fail: () => resolve(src),
        })
    })
}

/* 发送后轻量更新老人端未读角标（不带消息体，不覆盖对方消息） */
async function bumpUnread() {
    try {
        await mutate((s) => {
            s.familyUnread = Object.assign({}, s.familyUnread, { elder: ((s.familyUnread && s.familyUnread.elder) || 0) + 1 })
            s.lastInteractionAt = new Date().toISOString()
            return s
        })
    } catch (e) { /* 角标失败不影响消息送达 */ }
}

Page({
    data: {
        authState: 'checking',
        loading: true,
        messages: [],
        input: '',
        sending: false,
        loadError: '',
        scrollKey: '',
    },

    async onShow() {
        this.setData({ authState: 'checking', loading: true, loadError: '' })
        const session = await getApp().currentSession()
        if (!session) {
            getApp().resetSession()
            this.stopPolling()
            this.setData({ authState: 'signed-out', loading: false })
            return
        }
        this.setData({ authState: 'signed-in' })
        await this.loadMessages()
        this.startPolling()
    },

    onHide() { this.stopPolling() },
    onUnload() { this.stopPolling() },

    /* v60：聊天页停留期间每 5 秒静默拉一次云端 */
    startPolling() {
        this.stopPolling()
        this._pollTimer = setInterval(() => {
            if (!this.data.sending) this.loadMessages(true)
        }, 5000)
    },
    stopPolling() {
        if (this._pollTimer) { clearInterval(this._pollTimer); this._pollTimer = null }
    },

    async loadMessages(quiet) {
        if (this._loading) return
        this._loading = true
        if (!quiet) this.setData({ loading: true, loadError: '' })
        try {
            const raw = await chatLoad()
            const chat = trimOldMedia(Array.isArray(raw) ? raw : [])
            // 兼容历史云端路径（imagePath/videoPath）
            const pathSet = {}
            chat.forEach(m => {
                if (m.imagePath) pathSet[m.imagePath] = true
                if (m.videoPath) pathSet[m.videoPath] = true
            })
            const paths = Object.keys(pathSet)
            let signedMap = {}
            if (paths.length) {
                try {
                    const signed = await cloud.storage.createSignedUrls(paths, 3600)
                    const arr = signed && (signed.data || signed)
                    if (Array.isArray(arr)) {
                        arr.forEach(it => {
                            if (it && it.path && it.signedUrl) signedMap[it.path] = it.signedUrl
                        })
                    }
                } catch (e) { /* 换取失败则不影响内联媒体 */ }
            }
            const fs = wx.getFileSystemManager()
            const dir = wx.env.USER_DATA_PATH
            const messages = chat.map(m => {
                let image = ''
                if (m.image && m.image !== '[照片]' && m.image !== '[视频]' && m.image.indexOf('data:image/') === 0) {
                    image = m.image
                } else if (m.imagePath && signedMap[m.imagePath]) {
                    image = signedMap[m.imagePath]
                }
                let video = ''
                const isInlineWebm = !!(m.video && m.video.indexOf('data:video/webm') === 0)
                if (m.video && m.video.indexOf('data:video/') === 0) {
                    const isMp4 = !isInlineWebm
                    const ext = isMp4 ? '.mp4' : '.webm'
                    const fp = dir + '/nsv-' + String(m.id || 'x').replace(/[^A-Za-z0-9_-]/g, '') + ext
                    try {
                        const b64 = m.video.slice(m.video.indexOf(',') + 1)
                        try { fs.unlinkSync(fp) } catch (e) {}
                        fs.writeFileSync(fp, b64, 'base64')
                        video = fp
                    } catch (e) {
                        console.error('[chat] 视频落盘失败', e)
                    }
                } else if (m.videoPath && signedMap[m.videoPath]) {
                    video = signedMap[m.videoPath]
                }
                // v95：解析位置消息（腾讯地图 GCJ-02），提取详细地址 + 坐标，渲染微信风格地图卡片
                let location = null
                let rawText = m.text || ''
                const locIdx = rawText.indexOf('（📍')
                const locMatch = rawText.match(/（📍\s*位置(?:（[^）]*）)?：纬度\s*(\d+\.\d+)[，,]\s*经度\s*(\d+\.\d+)/)
                    || rawText.match(/纬度\s*(\d+\.\d+)[，,]\s*经度\s*(\d+\.\d+)/)
                    || rawText.match(/coord:(\d+\.\d+),(\d+\.\d+)/)
                if (locMatch) {
                    const lat = parseFloat(locMatch[1]), lng = parseFloat(locMatch[2])
                    const head = locIdx >= 0 ? rawText.slice(0, locIdx).trim() : ''
                    const coarse = /（网络大致位置）|（大致位置）/.test(head)
                    let address = head.replace(/^我在这里[:：]\s*/, '').replace(/（网络大致位置）|（大致位置）/g, '').trim()
                    let bodyText = ''
                    if (!address || address === '我需要帮助') address = ''
                    else if (!/^我在这里[:：]/.test(head)) { bodyText = head; address = '' }
                    location = {
                        lat, lng, address, coarse,
                        markers: [{ id: 1, latitude: lat, longitude: lng, iconPath: '/images/loc-marker.png', width: 28, height: 40 }],
                    }
                    // 位置单独用地图卡片展示，正文不再刷坐标和重复地址
                    rawText = bodyText
                }
                return {
                    id: m.id || msgId(),
                    from: m.from,
                    mine: m.from === 'family',
                    type: m.type || 'text',
                    text: rawText,
                    image,
                    video,
                    location,
                    videoUnsupported: !!(m.type === 'video' && isInlineWebm && video && !video.startsWith('http')),
                    // v85：trimOldMedia 裁掉的历史视频不再一直显示「加载中…」
                    videoExpired: !!(m.type === 'video' && !video && !isInlineWebm),
                    time: m.time || '',
                }
            })
            this.setData({ loading: false, messages, scrollKey: 'msg-' + (messages.length - 1) })
        } catch (e) {
            this.setData({ loading: false, loadError: (e && e.message) || '加载失败' })
        } finally {
            this._loading = false
        }
    },

    onInput(e) { this.setData({ input: e.detail.value }) },

    /* 发送文字：匿名 RPC 追加，与 APK 完全同源 */
    async sendText() {
        const text = (this.data.input || '').trim()
        if (!text || this.data.sending) return
        this.setData({ sending: true })
        const msg = {
            id: msgId(), from: 'family', type: 'text',
            text: text, image: '', time: nowTime(), read: false,
        }
        try {
            await chatAppend(msg)
            this.setData({ input: '' })
            await bumpUnread()
            await this.loadMessages()
        } catch (e) {
            wx.showToast({ title: (e && e.message) || '发送失败', icon: 'none' })
        } finally {
            this.setData({ sending: false })
        }
    },

    /* 发送图片：压缩 + base64 内联 + 匿名 RPC 追加 */
    async sendImage() {
        if (this.data.sending) return
        const picked = await new Promise(resolve => {
            wx.chooseMedia({
                count: 1, mediaType: ['image'], sourceType: ['album', 'camera'],
                success: (res) => resolve(res.tempFiles && res.tempFiles[0]),
                fail: () => resolve(null),
            })
        })
        if (!picked) return
        this.setData({ sending: true })
        wx.showLoading({ title: '发送中…', mask: true })
        try {
            let filePath = picked.tempFilePath
            const fs = wx.getFileSystemManager()
            if (typeof wx.compressImage === 'function') {
                filePath = await new Promise(resolve => wx.compressImage({
                    src: filePath, quality: 60,
                    success: res => resolve((res && res.tempFilePath) || filePath),
                    fail: () => resolve(filePath),
                }))
            }
            const ab = fs.readFileSync(filePath)
            if (ab.byteLength > MAX_INLINE) {
                wx.showToast({ title: '图片太大啦，请换一张', icon: 'none' })
                return
            }
            const dataUrl = 'data:image/jpeg;base64,' + abToBase64(ab)
            const msg = {
                id: msgId(), from: 'family', type: 'photo',
                text: '[照片]', image: dataUrl,
                time: nowTime(), read: false,
            }
            await chatAppend(msg)
            await bumpUnread()
            await this.loadMessages()
        } catch (e) {
            wx.showToast({ title: (e && e.message) || '图片发送失败', icon: 'none' })
        } finally {
            wx.hideLoading()
            this.setData({ sending: false })
        }
    },

    /* 发送视频：压缩 + base64 内联 + 匿名 RPC 追加（两端互通） */
    async sendVideo() {
        if (this.data.sending) return
        const picked = await new Promise(resolve => {
            wx.chooseMedia({
                count: 1, mediaType: ['video'], sourceType: ['album', 'camera'],
                maxDuration: 15, compressed: true,
                success: (res) => resolve(res.tempFiles && res.tempFiles[0]),
                fail: () => resolve(null),
            })
        })
        if (!picked) return
        this.setData({ sending: true })
        wx.showLoading({ title: '视频处理中…', mask: true })
        try {
            let filePath = picked.tempFilePath
            const fs = wx.getFileSystemManager()
            let ab = fs.readFileSync(filePath)
            if (ab.byteLength > MAX_INLINE) {
                wx.showLoading({ title: '正在压缩视频…', mask: true })
                filePath = await compressVideo(filePath)
                ab = fs.readFileSync(filePath)
            }
            if (ab.byteLength > MAX_INLINE) {
                wx.showToast({ title: '视频太长啦，请选 15 秒以内的短视频', icon: 'none' })
                return
            }
            const lower = filePath.toLowerCase()
            const mime = lower.indexOf('.webm') >= 0 ? 'video/webm' : (lower.indexOf('.mov') >= 0 ? 'video/quicktime' : 'video/mp4')
            const dataUrl = 'data:' + mime + ';base64,' + abToBase64(ab)
            const msg = {
                id: msgId(), from: 'family', type: 'video',
                text: '[视频]', image: '[视频]', video: dataUrl,
                time: nowTime(), read: false,
            }
            await chatAppend(msg)
            await bumpUnread()
            await this.loadMessages()
        } catch (e) {
            wx.showToast({ title: (e && e.message) || '视频发送失败', icon: 'none' })
        } finally {
            wx.hideLoading()
            this.setData({ sending: false })
        }
    },

    previewImage(e) {
        const url = e.currentTarget.dataset.url
        if (url) wx.previewImage({ urls: [url], current: url })
    },

    /* v95：点击位置卡片，用微信内置腾讯地图打开（GCJ-02 坐标，合规地图源，带详细地址） */
    openLocation(e) {
        const d = e.currentTarget.dataset || {}
        const lat = Number(d.lat)
        const lng = Number(d.lng)
        if (!isFinite(lat) || !isFinite(lng)) return
        const addr = d.address || '老人发来的位置'
        wx.openLocation({
            latitude: lat,
            longitude: lng,
            name: addr,
            address: addr,
            scale: 16,
        })
    },

    onSignedIn() { getApp().resetSession(); this.onShow() },
    retry() { this.loadMessages() },
})
