module.exports = {
  apps: [
    {
      name: "examforge-web",
      cwd: "./apps/web",
      script: "node_modules/.bin/next",
      args: "start -p 3000 -H 127.0.0.1",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_memory_restart: "900M",
      env: {
        NODE_ENV: "production",
        PORT: 3000,
      },
    },
    {
      name: "examforge-realtime",
      cwd: "./apps/realtime",
      script: "dist/index.js",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_memory_restart: "350M",
      env: {
        NODE_ENV: "production",
        REALTIME_PORT: 3001,
      },
    },
    {
      name: "examforge-worker",
      cwd: "./apps/worker",
      script: "dist/index.js",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      max_memory_restart: "700M",
      env: {
        NODE_ENV: "production",
        WORKER_CONCURRENCY: 4,
      },
    },
  ],
};
