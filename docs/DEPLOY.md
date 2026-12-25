# 部署

所有资源同源，运行时不请求任何第三方 CDN、字体或地图服务。整包约 4 MB；手机加载低清地球贴图，桌面加载高清。

## 方式一：纯静态（最简单，模拟模式）

`npm run build` 后把 `dist/` 上传到任意静态空间（对象存储 + CDN、Nginx、GitHub Pages）。使用相对路径，可放在子目录。必须用 HTTPS 才能使用全屏、分享等浏览器能力。

## 方式二：Node 服务（可接真实 AI）

```bash
npm ci && npm run build
ANTHROPIC_API_KEY=… ANTHROPIC_MODEL=… PORT=8787 TRUST_PROXY=1 npm start
```

推荐用 systemd 或 pm2 常驻，前面放 Nginx：

```nginx
server {
  listen 443 ssl http2;
  server_name example.com;
  # ssl_certificate / ssl_certificate_key …
  location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_read_timeout 40s;
  }
}
```

* `TRUST_PROXY=1` 只在确实位于反向代理之后时设置，否则访客可以伪造 IP 绕过限流。上面的配置用 `$remote_addr` 覆盖该头，不要改成追加。
* 费用保护：`AI_PER_MINUTE`（每 IP）与 `AI_PER_DAY`（全站）。计数在内存里，重启清零，多实例各算各的。请同时在模型供应商后台设置消费上限。
* `ANTHROPIC_BASE_URL` 可指向自己的合规网关。

## 中国大陆

* 页面本身不依赖境外服务，可以放在大陆的对象存储 / CDN / 云主机。使用大陆节点和自有域名需要先完成 ICP 备案。
* 默认的 AI 接口在境外：大陆服务器通常无法稳定直连，供应商也有服务地区限制。不接 AI 时游戏完整可玩。要换成境内模型，只需改写 `server/index.mjs` 的 `runTurn()`：输入为 `SYSTEM` 与 `userMessage(request)`，返回值交给 `sanitizeTurnShape()`，前端无需改动。
* 面向公众提供生成式 AI 服务时，请先确认当地的备案与内容合规要求。

## 微信

* 直接发送 HTTPS 链接即可打开，无需登录。需要支持 WebGL2；不支持时会显示提示。
* 微信内不能直接下载文件，明信片以图片显示，长按保存或转发。
* 自定义分享卡片需要已认证的公众号与 JS-SDK 签名，未实现。
* 声音在首次触摸之后才会响起，这是系统限制。
