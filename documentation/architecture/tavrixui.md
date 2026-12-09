# TavrixUI component source

TavrixUI is an optional source of React components and interaction patterns for LuyenTap, not a replacement design system.

- Catalog: https://tavrixui.vercel.app/components
- Registry: https://tavrixui.vercel.app/r/registry.json
- Source: https://github.com/cavaldos/TavrixUI

The root `components.json` registers the `@tavrixui` namespace for the shadcn CLI. React 19 and Tailwind CSS v4 are already present in the project. Inspect a published item before adding it:

```sh
npx shadcn@latest view @tavrixui/badge
npx shadcn@latest add @tavrixui/badge
```

Review the resulting source and CSS imports, dependencies, and license before using an imported component. Some catalog entries are previews rather than installable registry items. Preserve the upstream MIT notice where applicable. Keep imported components under `src/components/ui/tavrixui/`; do not overwrite existing shared primitives or replace global styles. The registry may contain unresolved imports, so validate each imported item with the project tooling.

Follow `DESIGN.md` and `documentation/architecture/ui-design-standards.md` before incorporating components into teacher or student workflows. Adapt visual tokens, accessibility, responsive behavior, and real application state to the owning surface. Existing shared primitives take precedence when they already meet the need. No new global theme or runtime dependency is required merely to register the catalog.
