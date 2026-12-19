import { CreateResourceSchema } from './resources.schemas.js';
import { isHttpUrl, URL_MAX_LENGTH } from './resource-url.js';

describe('isHttpUrl', () => {
  it.each([
    'https://example.com',
    'http://example.com/path?q=1#top',
    'https://sub.example.com:8443/a',
    'HTTPS://EXAMPLE.COM',
    'http://localhost:3000',
    'http://192.168.0.1/x',
  ])('accepts %s', (url) => {
    expect(isHttpUrl(url)).toBe(true);
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'ftp://example.com/file',
    'mailto:me@example.com',
    '//example.com',
    '/relative/path',
    'example.com',
    'http:example.com',
    'https://',
    'http://exa mple.com',
    'http://exa\nmple.com',
    'http://exa\tmple.com/x',
    'https://example.com/a\rb',
    'https://example.com/a\u0000b',
    'https://example.com/\u007F',
    'https://example.com/a b',
    'https:///example.com',
    'http:////example.com',
    '',
  ])('rejects %j', (url) => {
    expect(isHttpUrl(url)).toBe(false);
  });

  it('rejects a url longer than 2048 characters', () => {
    const long = `https://example.com/${'a'.repeat(URL_MAX_LENGTH)}`;
    expect(isHttpUrl(long)).toBe(false);
    const fits = `https://example.com/${'a'.repeat(URL_MAX_LENGTH - 'https://example.com/'.length)}`;
    expect(fits).toHaveLength(URL_MAX_LENGTH);
    expect(isHttpUrl(fits)).toBe(true);
  });
});

describe('resource url in the create schema', () => {
  const parse = (url: unknown) => CreateResourceSchema.safeParse({ title: 'T', url });

  it('trims the url and stores an empty one as null', () => {
    expect(parse('  https://example.com  ')).toMatchObject({ success: true, data: { url: 'https://example.com' } });
    expect(parse('   ')).toMatchObject({ success: true, data: { url: null } });
    expect(parse(null)).toMatchObject({ success: true, data: { url: null } });
  });

  it('may be left out', () => {
    const result = CreateResourceSchema.safeParse({ title: 'T' });
    expect(result.success).toBe(true);
    expect(result.data).not.toHaveProperty('url');
  });

  it.each(['javascript:alert(1)', 'data:text/plain,hi', 'file:///x', 'ftp://example.com', '/relative'])(
    'refuses %s',
    (url) => {
      expect(parse(url).success).toBe(false);
    },
  );
});
