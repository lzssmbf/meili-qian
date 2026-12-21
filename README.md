# Meili Money

A private, local-first work and money tracker. All records stay in this browser using IndexedDB; there is no login, cloud sync, or server storage.

## Features

- Track workplaces, shifts, days off, salary payments, and Bank/Cash balances.
- Review monthly calendar, salary, categorized income and expenses, and reports.
- Customize hourly rates, holiday pay, categories, and appearance.
- Export a JSON backup and restore by replacing or merging non-conflicting records.
- Install as a PWA on supported browsers and use saved data offline.

## Development

```sh
npm install
npm run dev
npm run build
npm run lint
```

## Data and backups

Data is stored locally in the browser's IndexedDB. Clearing site data or losing access to this device can permanently remove records. Download JSON backups regularly and store them somewhere safe. The app does not upload data. Restore validates a backup and lets you replace the current records or merge records with non-conflicting IDs; matching IDs keep the existing record.

The production PWA is configured for the `/meili-qian/` path. Its service worker caches the app shell and static assets for offline launch. It does not clear or manage IndexedDB data.
