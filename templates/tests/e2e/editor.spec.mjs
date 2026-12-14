// Opens pages (those with an `id` in env/urls.json) and, with `templates: true`,
// the theme's block templates and template parts in the block editor, and fails
// on invalid or unregistered blocks and JavaScript errors. For block themes and
// sites that use the block editor; with the Classic Editor there's nothing to check.
import { defineEditorTests } from '@stevygee/wp-test-kit/playwright';

defineEditorTests( { templates: false } );
