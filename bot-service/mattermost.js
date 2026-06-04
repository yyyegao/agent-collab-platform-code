const WebSocket = require('ws');

class MattermostClient {
  constructor({ url, token, botUserId, botUsername }) {
    this.url = url;
    this.token = token;
    this.botUserId = botUserId;
    this.botUsername = botUsername;
    this.ws = null;
    this.shouldReconnect = true;
    this.reconnectDelay = 3000;
    this.handlers = new Map();
    this._processedPosts = new Set();

    // HTTP API 客户端（带认证的 fetch 封装）
    this.api = {
      get: (path) => this._apiCall('GET', path),
      post: (path, body) => this._apiCall('POST', path, body),
    };
  }

  // 调用 Mattermost REST API（带认证）
  async _apiCall(method, path, body) {
    const url = `${this.url}${path}`;
    const opts = {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
    };
    if (body) opts.body = JSON.stringify(body);
    const res = await fetch(url, opts);
    if (!res.ok) {
      const err = await res.json().catch(() => ({ message: res.statusText }));
      throw new Error(err.message || `HTTP ${res.status}`);
    }
    return res.json();
  }

  // 发送 WebSocket 消息
  _send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  // 事件发射器
  emit(event, data) {
    const handler = this.handlers.get(event);
    if (handler) handler(data);
    const allHandler = this.handlers.get('*');
    if (allHandler) allHandler({ event, data });
  }

  // 连接 RTM WebSocket
  async connect() {
    const wsUrl = this.url.replace('http', 'ws') + '/api/v4/websocket';
    console.log(`[mm] Connecting to ${wsUrl}`);

    this.ws = new WebSocket(wsUrl, {
      headers: { Authorization: `Bearer ${this.token}` }
    });

    this.ws.on('open', () => {
      console.log('[mm] WebSocket connected, sending auth...');
      this._send({ action: 'authentication_challenge', data: { token: this.token } });
    });

    this.ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        this._handleMessage(msg);
      } catch (e) {
        console.error('[mm] Failed to parse message:', e);
      }
    });

    this.ws.on('close', (code, reason) => {
      console.log(`[mm] WebSocket closed: code=${code} reason=${reason}`);
      if (this.shouldReconnect) {
        console.log(`[mm] Reconnecting in ${this.reconnectDelay}ms...`);
        setTimeout(() => this.connect(), this.reconnectDelay);
      }
    });

    this.ws.on('error', (err) => {
      console.error('[mm] WebSocket error:', err.message);
    });
  }

  _handleMessage(msg) {
    const { event, data } = msg;

    // ── RTM 连接成功后启动轮询（RTM 不保证能收到 posted 事件，需要轮询保底）──
    // 注意：RTM 和轮询可能收到相同消息，靠 _processedPosts (postId 去重) 避免重复
    if (!this._pollInterval && event === 'status_change') {
      console.log('[mm] RTM connected, starting poll for DMs...');
      this._startPolling();
    }

    // ── posted 事件（Mattermost RTM 会把 post 详情放在 data.post JSON 字符串里）──
    if (event === 'posted') {
      let postData = data;
      // data.post 是 JSON 字符串，需要解析
      if (typeof data?.post === 'string') {
        try {
          postData = JSON.parse(data.post);
        } catch (e) {
          console.error('[mm] Failed to parse post JSON:', e.message);
          return;
        }
      }

      const userId = postData?.user_id;
      const message = postData?.message;
      const channelId = postData?.channel_id || data?.channel_id;
      const rootId = postData?.root_id;
      const postId = postData?.id;
      const channelType = data?.channel_type; // 'D' = direct
      const channelDisplayName = data?.channel_display_name || '';

      // 跳过自己的消息（包括 RTM 广播回来的自己的 post）
      if (userId === this.botUserId) return;
      // 如果 channel_display_name 是 @phone（bot自己的名字），说明是 RTM 广播回来的自己的消息，跳过
      if (channelDisplayName === `@${this.botUsername}`) return;
      // 非私聊跳过
      if (channelType !== 'D') return;
      // 无文字内容跳过
      if (!message) return;

      // ── post_id 去重 ──────────────────────────────────────────
      if (this._processedPosts && this._processedPosts.has(postId)) {
        return; // 已在处理中，跳过
      }
      if (!this._processedPosts) this._processedPosts = new Set();
      this._processedPosts.add(postId);
      // 5分钟后清理
      setTimeout(() => this._processedPosts?.delete(postId), 5 * 60 * 1000);
      // ─────────────────────────────────────────────────────────

      // 触发 direct_message 事件
      this.emit('direct_message', {
        channelId,
        userId,
        message,
        rootId,
        postId,
        channelDisplayName,
      });
      return;
    }

    // 未知事件（调试用）
    console.log(`[mm] Unknown event: ${event}`, JSON.stringify(data || {}).substring(0, 200));
  }

  // 注册事件处理函数
  on(event, handler) {
    this.handlers.set(event, handler);
  }

  // ── 轮询 DM 频道（RTM 的后备，确保不漏消息）──────────────
  _startPolling() {
    // 每 3 秒轮询一次 DM 频道列表，找最新消息
    this._pollInterval = setInterval(async () => {
      try {
        // 获取 bot 所在的所有 DM channel
        const channels = await this.api.get('/api/v4/users/me/channels');
        for (const ch of channels) {
          if (ch.type !== 'D') continue; // 只处理 DM
          // 获取最新一条消息
          const msgs = await this.api.get(`/api/v4/channels/${ch.id}/posts?per_page=1&direction=down`);
          const posts = Object.values(msgs.posts || {});
          if (posts.length === 0) continue;
          const latest = posts.sort((a, b) => b.create_at - a.create_at)[0];
          if (latest.user_id === this.botUserId) continue; // 跳过自己的消息
          if (this._processedPosts && this._processedPosts.has(latest.id)) continue;

          // 2026-06-03 修复：polling emit 时也要 add postId（与 RTM posted 路径一致）
          // 否则同一条历史消息会被每 3 秒的 polling 反复 emit
          if (!this._processedPosts) this._processedPosts = new Set();
          this._processedPosts.add(latest.id);
          setTimeout(() => this._processedPosts?.delete(latest.id), 5 * 60 * 1000);

          // 触发 direct_message 事件
          this.emit('direct_message', {
            channelId: ch.id,
            userId: latest.user_id,
            message: latest.message,
            rootId: latest.root_id || '',
            postId: latest.id,
            channelDisplayName: ch.display_name || `@${ch.name}`,
          });
        }
      } catch (e) {
        console.warn('[mm] Poll error:', e.message);
      }
    }, 3000);
  }

  // 发送私信
  async postMessage(channelId, text) {
    try {
      const res = await this.api.post('/api/v4/posts', {
        channel_id: channelId,
        message: text,
      });
      return res;
    } catch (e) {
      console.error('[mm] postMessage error:', e.message);
      throw e;
    }
  }

  // 创建私有群聊频道（God 拉子Agent建群用）
  async createPrivateChannel(name, displayName, memberIds = []) {
    try {
      // 创建 private group channel (type = 'G')
      const channel = await this.api.post('/api/v4/channels', {
        name: name.toLowerCase().replace(/\s+/g, '-'),
        display_name: displayName,
        type: 'G',
        member_ids: memberIds,
      });

      // 如果创建时没传 member_ids，逐个添加
      if (memberIds.length > 0) {
        for (const userId of memberIds) {
          await this.api.post(`/api/v4/channels/${channel.id}/members`, {
            user_id: userId,
          });
        }
      }

      console.log(`[mm] Created group channel: ${channel.id} (${displayName}), members: ${memberIds.join(', ')}`);
      return channel;
    } catch (e) {
      console.error('[mm] createPrivateChannel error:', e.message);
      throw e;
    }
  }

  // 关闭连接
  disconnect() {
    this.shouldReconnect = false;
    if (this._pollInterval) {
      clearInterval(this._pollInterval);
      this._pollInterval = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}

module.exports = MattermostClient;
