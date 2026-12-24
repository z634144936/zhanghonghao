const { cloud, load, mutate, chatAppend } = require('../../utils/family-store')
const { nowTime, msgId } = require('../../utils/util')

/* v83：小程序 SDK 的 createMiniProgramFetch 明确不支持非字符串 body
   （"暂不支持非字符串 body（ArrayBuffer/FormData 待补）"），
   所以 cloud.storage.upload 在本小程序里必然抛错，图片/视频从来发不出去。
   改为与长辈端 APK 一致的「压缩 + base64 data URL 内联 + 匿名 RPC 追加」通道，
   不依赖登录 token、不依赖 storage；播放时把 data URL 写入本地用户目录再给 <video>。 */
const MAX_INLINE = 1.5 * 1024 * 1024

function abToBase64(ab) {
    const bytes = new Uint8Array(ab)
    let bin = ''
    const chunk = 0x8000
    for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
    }
    return typeof btoa === 'function' ? btoa(bin) : wx.arrayBufferToBase64(ab)
}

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

    /* v60：聊天页停留期间每 5 秒静默拉一次云端，APK/老人端发来的消息不用退出重进 */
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
            const s = (await load()) || {}
            const chat = Array.isArray(s.familyChat) ? s.familyChat : []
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
                if (m.videoPath && signedMap[m.videoPath]) {
                    video = signedMap[m.videoPath]
                } else if (m.video && m.video.indexOf('data:video/') === 0) {
                    // data URL 写入本地用户目录，<video> 才能播放
                    const isMp4 = m.video.indexOf('data:video/mp4') === 0
                    const fp = dir + '/nsv-' + String(m.id || 'x').replace(/[^A-Za-z0-9_-]/g, '') + (isMp4 ? '.mp4' : '.webm')
                    try {
                        const b64 = m.video.slice(m.video.indexOf(',') + 1)
                        fs.writeFileSync(fp, b64, 'base64')
                        video = fp
                    } catch (e) {
                        console.error('[chat] 视频落盘失败', e)
                    }
                }
                return {
                    id: m.id || msgId(),
                    from: m.from,
                    mine: m.from === 'family',
                    type: m.type || 'text',
                    text: m.text || '',
                    image,
                    video,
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

    /* 发送文字：写入共享 familyChat，老人端下次同步即可看到 */
    async sendText() {
        const text = (this.data.input || '').trim()
        if (!text || this.data.sending) return
        this.setData({ sending: true })
        const msg = {
            id: msgId(), from: 'family', type: 'text',
            text: text, image: '', time: nowTime(), read: false,
        }
        try {
            await mutate((s) => {
                s.familyChat = Array.isArray(s.familyChat) ? s.familyChat : []
                s.familyChat.push(msg)
                if (s.familyChat.length > 60) s.familyChat = s.familyChat.slice(-60)
                s.familyUnread = Object.assign({}, s.familyUnread, { elder: ((s.familyUnread && s.familyUnread.elder) || 0) + 1 })
                s.lastInteractionAt = new Date().toISOString()
                return s
            })
            this.setData({ input: '' })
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
        wx.showLoading({ title: '发送中…' })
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
            const s = (await load()) || {}
            const chat = trimOldMedia(Array.isArray(s.familyChat) ? s.familyChat : [])
            chat.push(msg)
            if (chat.length > 60) chat.splice(0, chat.length - 60)
            await chatAppend(msg)
            await mutate((st) => {
                st.familyChat = trimOldMedia(chat)
                st.lastInteractionAt = new Date().toISOString()
                return st
            })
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
                maxDuration: 20, compressed: true,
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
                filePath = await compressVideo(filePath)
                ab = fs.readFileSync(filePath)
            }
            if (ab.byteLength > MAX_INLINE) {
                wx.showToast({ title: '视频太长啦，请选 20 秒以内的短视频', icon: 'none' })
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
            const s = (await load()) || {}
            const chat = trimOldMedia(Array.isArray(s.familyChat) ? s.familyChat : [])
            chat.push(msg)
            if (chat.length > 60) chat.splice(0, chat.length - 60)
            await chatAppend(msg)
            await mutate((st) => {
                st.familyChat = trimOldMedia(chat)
                st.lastInteractionAt = new Date().toISOString()
                return st
            })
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

    onSignedIn() { getApp().resetSession(); this.onShow() },
    retry() { this.loadMessages() },
})
