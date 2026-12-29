// Plays Google for the e2e run: says yes to the sign-in and has two contacts.
import { createServer } from 'node:http';

const SCOPE = 'https://www.googleapis.com/auth/contacts.readonly';
const people = [
  {
    resourceName: 'people/c1',
    names: [{ givenName: 'Gia', familyName: 'Fromgoogle' }],
    emailAddresses: [{ value: 'gia@example.com', type: 'home' }],
    memberships: [{ contactGroupMembership: { contactGroupResourceName: 'contactGroups/c' } }],
  },
  { resourceName: 'people/c2', names: [{ givenName: 'Gus', familyName: 'Fromgoogle' }] },
];

export function startGoogle(port) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const json = (body) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === '/auth') {
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('state', url.searchParams.get('state'));
      back.searchParams.set('code', 'e2e-code');
      res.writeHead(302, { location: back.href });
      return res.end();
    }
    if (url.pathname === '/token')
      return json({ access_token: 'a', refresh_token: 'r', scope: SCOPE });
    if (url.pathname === '/v1/contactGroups')
      return json({
        contactGroups: [
          {
            resourceName: 'contactGroups/c',
            name: 'Climbing',
            groupType: 'USER_CONTACT_GROUP',
          },
        ],
      });
    if (url.pathname === '/v1/people/me/connections') return json({ connections: people });
    return json({});
  });
  server.listen(port, '127.0.0.1');
}
