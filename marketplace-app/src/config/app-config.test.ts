import { afterEach, describe, expect, it, jest } from '@jest/globals';

// dec-13 R5.3 F6: the app's "open on the web" links must point at the portal, not at a host that does not serve it.
describe('appConfig.supportWebsite', () => {
  const saved = process.env.EXPO_PUBLIC_WEB_BASE_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.EXPO_PUBLIC_WEB_BASE_URL;
    else process.env.EXPO_PUBLIC_WEB_BASE_URL = saved;
    jest.resetModules();
  });
  const load = () => {
    let site = '';
    jest.isolateModules(() => {
      // The module reads the environment when it loads, so each case needs a fresh copy: a static import cannot do that.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      site = require('./app-config').appConfig.supportWebsite;
    });
    return site;
  };

  it('defaults to the portal domain, gezalink.et', () => {
    delete process.env.EXPO_PUBLIC_WEB_BASE_URL;
    expect(load()).toBe('https://gezalink.et');
  });

  it('takes the build\'s web base URL and drops a trailing slash', () => {
    process.env.EXPO_PUBLIC_WEB_BASE_URL = 'https://staging.gezalink.et/';
    expect(load()).toBe('https://staging.gezalink.et');
  });

  it('treats an empty value as unset', () => {
    process.env.EXPO_PUBLIC_WEB_BASE_URL = '  ';
    expect(load()).toBe('https://gezalink.et');
  });
});
