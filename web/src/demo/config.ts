export const ROOT = '/openlingxing-sandbox';
export const IS_TEST = false;
export const config = {
  port: 0, dbPath: 'browser.sqlite', secret: 'public-simulation-only',
  adminUsername: 'admin', adminPassword: 'admin123', seedDemo: false,
  webDist: '/no-server-static-files', webDistExists: false,
  ai: { apiKey: '', baseUrl: '', model: '' },
  app: { name: 'openlingxing', version: '0.2.0-pages' },
};
