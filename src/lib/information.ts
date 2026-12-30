export const informationPages = [
  { slug: 'about-us', title: 'About us' },
  { slug: 'contact-us', title: 'Contact us' },
  { slug: 'shipping-returns', title: 'Shipping & Returns' },
  { slug: 'request-return', title: 'Request a return' },
  { slug: 'payment', title: 'Payment' },
  { slug: 'warranty', title: 'Warranty' },
  { slug: 'privacy-policy', title: 'Privacy Policy' },
  { slug: 'terms-and-conditions', title: 'Terms & Conditions' },
  { slug: 'cookies-policy', title: 'Cookies Policy' },
] as const;

export type InformationSlug = typeof informationPages[number]['slug'];
