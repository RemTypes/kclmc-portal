import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'BMC Form Formatter',
  description:
    'Committee-only BMC Form Formatter for normalizing Google Form insurance responses into the 20-column BMC club portal CSV.',
};

export default function BmcFormFormatterLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
