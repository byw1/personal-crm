import type { MetadataRoute } from 'next';
import { BRAND, SURFACE } from '@crm/brand';

/** Makes the app installable: "Add to Home Screen" on a phone, "Install" in Chrome. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND.name,
    short_name: BRAND.name.length > 12 ? BRAND.name.split(/\s+/).pop()! : BRAND.name,
    description: BRAND.tagline,
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: SURFACE.light,
    theme_color: SURFACE.light,
    icons: [
      { src: '/icons/192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    // Android's Share menu: contacts, pages and text. The service worker takes
    // the post (public/sw.js) and opens /share with it.
    share_target: {
      action: '/api/share',
      method: 'post',
      enctype: 'multipart/form-data',
      params: {
        title: 'title',
        text: 'text',
        url: 'url',
        files: [
          {
            name: 'contacts',
            accept: ['text/vcard', 'text/x-vcard', 'text/directory', '.vcf'],
          },
        ],
      },
    },
    shortcuts: [
      { name: 'New person', url: '/people/new' },
      { name: 'People', url: '/people' },
      { name: 'Who’s due', url: '/people?health=due' },
    ],
  };
}
