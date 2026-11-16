# Welcome to your Lovable project

## Platform and UI requirements

- **Light mode only:** The UI must always have bright, light-mode backgrounds, regardless of the operating system or browser theme. Do not add dark mode or follow system color-scheme preferences.
- **Windows POS only:** Design for Windows desktop POS displays. Mobile support and mobile-specific responsive layouts are out of scope; accommodate POS display and desktop window sizes instead.

## Branding and theme

The PWA uses the Ryong POS assets in `public/` and the light Ryong Blue palette
documented in `docs/pwa-color-palette-ryong-blue.html`. Shared color tokens live
in `src/index.css`; the generated PWA manifest is configured in `vite.config.ts`.
Store-specific names and logos continue to override the default app branding.

## Admin form dialogs

Admin create/edit forms and order-management dialogs use the shared
`DialogContent` form variant, capped at 896px wide with 24px window margins.
`DialogBody` scrolls within 90% of the viewport height while the title and
footer remain visible. Menu item, category, and staff forms use two columns
to make use of desktop space. Confirmation and password dialogs stay compact;
POS dialog sizing is unchanged.

## Closing previews

Close Shift and Close Day use wide, responsive previews. Order metrics and cup-size
totals appear side by side in desktop-width windows and stack in narrower
windows. Both dialogs maintain a height of 90% of the dynamic viewport to avoid
layout shifts between order-history pages, including when there are few or no orders. The
order list scrolls while the summaries, pagination controls, and confirmation
buttons stay visible. Order history shows 10 orders per page and resets on
reopening. Close Day keeps an independent page for each shift; its fixed shift
picker selects which shift to paginate and brings that shift into view.

## Project info

**URL**: https://lovable.dev/projects/REPLACE_WITH_PROJECT_ID

## How can I edit this code?

There are several ways of editing your application.

**Use Lovable**

Simply visit the [Lovable Project](https://lovable.dev/projects/REPLACE_WITH_PROJECT_ID) and start prompting.

Changes made via Lovable will be committed automatically to this repo.

**Use your preferred IDE**

If you want to work locally using your own IDE, you can clone this repo and push changes. Pushed changes will also be reflected in Lovable.

The only requirement is having Node.js & npm installed - [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating)

Follow these steps:

```sh
# Step 1: Clone the repository using the project's Git URL.
git clone <YOUR_GIT_URL>

# Step 2: Navigate to the project directory.
cd <YOUR_PROJECT_NAME>

# Step 3: Install the necessary dependencies.
npm i

# Step 4: Start the development server with auto-reloading and an instant preview.
npm run dev
```

**Edit a file directly in GitHub**

- Navigate to the desired file(s).
- Click the "Edit" button (pencil icon) at the top right of the file view.
- Make your changes and commit the changes.

**Use GitHub Codespaces**

- Navigate to the main page of your repository.
- Click on the "Code" button (green button) near the top right.
- Select the "Codespaces" tab.
- Click on "New codespace" to launch a new Codespace environment.
- Edit files directly within the Codespace and commit and push your changes once you're done.

## What technologies are used for this project?

This project is built with:

- Vite
- TypeScript
- React
- shadcn-ui
- Tailwind CSS

## How can I deploy this project?

Simply open [Lovable](https://lovable.dev/projects/REPLACE_WITH_PROJECT_ID) and click on Share -> Publish.

## Can I connect a custom domain to my Lovable project?

Yes, you can!

To connect a domain, navigate to Project > Settings > Domains and click Connect Domain.

Read more here: [Setting up a custom domain](https://docs.lovable.dev/features/custom-domain#custom-domain)
