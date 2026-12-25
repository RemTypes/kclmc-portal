import { MetadataRoute } from 'next';
import { getSiteUrl } from '@/config/club.config';

export default function robots(): MetadataRoute.Robots {
  const siteUrl = getSiteUrl();
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin/', '/api/', '/403'],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
