const { cloud, load, mutate } = require('../../utils/family-store')
const { nowTime, msgId } = require('../../utils/util')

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
            // 收集需要换取签名 URL 的存储路径（图片 + 视频）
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
                } catch (e) { /* 换取失败则图片暂不显示，不影响文字 */ }
            }
            const messages = chat.map(m => ({
                id: m.id || msgId(),
                from: m.from,
                mine: m.from === 'family',
                type: m.type || 'text',
                text: m.text || '',
                image: (m.image && m.image !== '[照片]' && m.image !== '[视频]') ? m.image : (m.imagePath ? signedMap[m.imagePath] : ''),
                video: m.videoPath ? (signedMap[m.videoPath] || '') : '',
                time: m.time || '',
            }))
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

    /* 发送图片：临时文件 → ArrayBuffer → 云存储 → familyChat.imagePath */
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
            const session = await getApp().currentSession()
            const uid = session && session.user && session.user.id
            if (!uid) throw new Error('请先登录')
            const filePath = picked.tempFilePath
            const ext = ((filePath.match(/\.(jpg|jpeg|png|gif|webp)$/i) || [])[1] || 'jpg').replace('.', '').toLowerCase()
            const key = cloud.storage.userPath(uid, 'family/' + Date.now() + '-' + Math.floor(Math.random() * 10000) + '.' + ext)

            const fs = wx.getFileSystemManager()
            const arrayBuffer = fs.readFileSync(filePath)
            const contentType = 'image/' + (ext === 'jpg' ? 'jpeg' : ext)
            const uploaded = await cloud.storage.upload(key, arrayBuffer, { contentType, upsert: false })
            if (uploaded && uploaded.error) throw uploaded.error

            const msg = {
                id: msgId(), from: 'family', type: 'photo',
                text: '[照片]', image: '[照片]', imagePath: key,
                time: nowTime(), read: false,
            }
            await mutate((s) => {
                s.familyChat = Array.isArray(s.familyChat) ? s.familyChat : []
                s.familyChat.push(msg)
                if (s.familyChat.length > 60) s.familyChat = s.familyChat.slice(-60)
                s.lastInteractionAt = new Date().toISOString()
                return s
            })
            await this.loadMessages()
        } catch (e) {
            wx.showToast({ title: (e && e.message) || '图片发送失败', icon: 'none' })
        } finally {
            wx.hideLoading()
            this.setData({ sending: false })
        }
    },

    /* 发送视频：临时文件 → ArrayBuffer → 云存储 → familyChat.videoPath */
    async sendVideo() {
        if (this.data.sending) return
        const picked = await new Promise(resolve => {
            wx.chooseMedia({
                count: 1, mediaType: ['video'], sourceType: ['album', 'camera'],
                maxDuration: 60,
                success: (res) => resolve(res.tempFiles && res.tempFiles[0]),
                fail: () => resolve(null),
            })
        })
        if (!picked) return
        this.setData({ sending: true })
        wx.showLoading({ title: '发送中…' })
        try {
            const session = await getApp().currentSession()
            const uid = session && session.user && session.user.id
            if (!uid) throw new Error('请先登录')
            const filePath = picked.tempFilePath
            // 视频统一用 mp4；小程序拍摄/相册视频基本都是 mp4
            const ext = ((filePath.match(/\.(mp4|mov|m4v|webm)$/i) || [])[1] || 'mp4').replace('.', '').toLowerCase()
            const key = cloud.storage.userPath(uid, 'family/video-' + Date.now() + '-' + Math.floor(Math.random() * 10000) + '.' + ext)
            const fs = wx.getFileSystemManager()
            const arrayBuffer = fs.readFileSync(filePath)
            const contentType = ext === 'mov' ? 'video/quicktime' : (ext === 'webm' ? 'video/webm' : 'video/mp4')
            const uploaded = await cloud.storage.upload(key, arrayBuffer, { contentType, upsert: false })
            if (uploaded && uploaded.error) throw uploaded.error

            const msg = {
                id: msgId(), from: 'family', type: 'video',
                text: '[视频]', image: '[视频]', videoPath: key,
                time: nowTime(), read: false,
            }
            await mutate((s) => {
                s.familyChat = Array.isArray(s.familyChat) ? s.familyChat : []
                s.familyChat.push(msg)
                if (s.familyChat.length > 60) s.familyChat = s.familyChat.slice(-60)
                s.lastInteractionAt = new Date().toISOString()
                return s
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
