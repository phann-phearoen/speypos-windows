import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { StoreBrand } from './StoreBrand';

const branding = vi.hoisted(() => ({
  name: 'Cafe',
  logo: null as string | null,
  custom: false,
}));

vi.mock('@/contexts/SettingsContext', () => ({
  useSettings: () => ({
    getBrandName: () => branding.name,
    getBrandLogo: () => branding.logo,
    hasCustomBranding: () => branding.custom,
  }),
}));

beforeEach(() => {
  branding.name = 'Cafe';
  branding.logo = null;
  branding.custom = false;
});

it('uses the Ryong mark and name when the store has no custom branding', () => {
  render(<StoreBrand />);

  expect(screen.getByText('Ryong POS')).toBeInTheDocument();
  expect(screen.getByRole('presentation')).toHaveAttribute('src', '/favicon.svg');
});

it('gives the standalone Ryong mark an accessible name', () => {
  render(<StoreBrand variant="logo-only" />);

  expect(screen.getByRole('img', { name: 'Ryong POS' })).toHaveAttribute('src', '/favicon.svg');
});

it('continues to display the custom store logo and name', () => {
  branding.custom = true;
  branding.logo = '/cafe.png';
  render(<StoreBrand />);

  expect(screen.getByRole('img', { name: 'Cafe' })).toHaveAttribute('src', '/cafe.png');
  expect(screen.getByText('Cafe')).toBeInTheDocument();
  expect(screen.queryByText('Ryong POS')).not.toBeInTheDocument();
});

it('continues to use the store initial when a custom brand has no logo', () => {
  branding.custom = true;
  render(<StoreBrand />);

  expect(screen.getByText('C')).toBeInTheDocument();
  expect(screen.getByText('Cafe')).toBeInTheDocument();
  expect(screen.queryByText('Ryong POS')).not.toBeInTheDocument();
});
