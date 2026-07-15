// tests/setup.js — variáveis de ambiente necessárias para importar api/server.js em teste,
// sem depender de Redis/Supabase/Telegram reais (esses módulos são mockados em cada teste).
process.env.ADMIN_PASSWORD  = 'test-admin-password'
process.env.INTERNAL_KEY    = 'test-internal-key'
process.env.REDIS_PASSWORD  = 'test-redis-password'
process.env.NODE_ENV        = 'test'
