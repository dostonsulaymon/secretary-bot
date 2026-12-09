// PM2 process config. Build first (`npm run build`), then `pm2 start ecosystem.config.js`.
module.exports = {
  apps: [
    {
      name: "secretary-bot",
      script: "dist/index.js",
      instances: 1,
      autorestart: true,
      max_restarts: 10,
      // Back off (1s, 1.5s, … up to 15s) so a boot before the network is up, or a 409
      // from a second instance, doesn't burn all 10 restarts in seconds and stay down.
      exp_backoff_restart_delay: 1000,
      watch: false,
      env: {
        NODE_ENV: "production",
      },
    },
    {
      // Local speech-to-text for voice notes (AI_PROVIDER_TRANSCRIBE=whisper,
      // WHISPER_BASE_URL=http://127.0.0.1:8090/v1). Needs `pip install openai-whisper`.
      name: "secretary-whisper",
      script: "scripts/whisper-server.py",
      interpreter: "python3",
      instances: 1,
      autorestart: true,
      max_restarts: 10,
      exp_backoff_restart_delay: 1000,
      watch: false,
    },
  ],
};
