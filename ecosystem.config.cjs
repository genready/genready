module.exports = {
  apps: [{
    name: 'genready',
    script: 'dist/index.js',
    cwd: '/home/petko/genready-ai',
    instances: 2,
    exec_mode: 'cluster',
    env_production: {
      NODE_ENV: 'production',
      PORT: 5000,
    },
    // Restart on crash
    autorestart: true,
    max_restarts: 10,
    restart_delay: 5000,
    // Memory limit
    max_memory_restart: '512M',
    // Logging
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    error_file: '/home/petko/genready-ai/logs/error.log',
    out_file: '/home/petko/genready-ai/logs/out.log',
    merge_logs: true,
    // Graceful shutdown
    kill_timeout: 5000,
    listen_timeout: 10000,
    // Watch (disabled in production)
    watch: false,
  }]
};
