# Dhamaal

Party games for adults (18+): same room or online, in English, Telugu, Hindi, Tamil, Malayalam and Kannada.

- `public/`: the website
- `rooms/`: a separate Cloudflare app, `dhamaal-rooms`. It passes messages between phones in an online room. It saves nothing.

Cloudflare: Worker name `dhamaal`, no build command, deploy command `npx wrangler deploy`.
