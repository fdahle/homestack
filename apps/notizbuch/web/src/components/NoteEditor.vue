<script setup>
import { computed, ref, watch } from 'vue';
import { EditorContent, useEditor } from '@tiptap/vue-3';
import StarterKit from '@tiptap/starter-kit';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from 'tiptap-markdown';
import { t } from '../i18n.js';
import { showToast } from '../util.js';
import { checklistCount } from '../lib/markdown.js';
import { deleteChecked, sortCheckedToBottom, uncheckAll } from '../lib/checklist.js';
import Icon from '../kit/components/Icon.vue';

// The note's text: you write with formatting (lists, checklists, headings, …), it's kept
// as Markdown. Typing Markdown works too ("- [ ] " starts a checklist, "# " a heading).
// Pictures and files pasted in become attachments (emitted as `files`), not part of the text.
// tools: show the formatting buttons (they're only needed now and then).
const props = defineProps({
  modelValue: { type: String, default: '' },
  editable: { type: Boolean, default: true },
  tools: Boolean,
});
const emit = defineEmits(['update:modelValue', 'files']);

let last = props.modelValue;
const markdown = ref(props.modelValue);

// Active link under the cursor/tap: shown as a compact bar so links open on touch devices
// without stopping you from editing the link text.
const SAFE_LINK = /^(https?:|mailto:|tel:)/i;
const safeHref = (href) => (typeof href === 'string' && SAFE_LINK.test(href.trim()) ? href.trim() : '');
const activeLink = ref('');
const linkDismissed = ref(false);
const linkLabel = computed(() => activeLink.value.replace(/^https?:\/\//i, '').replace(/\/$/, ''));

function syncLink(e) {
  const next = safeHref(e?.getAttributes('link')?.href);
  if (next !== activeLink.value) linkDismissed.value = false;
  activeLink.value = next;
}

// Checklists are kept as tight lists (no empty line between the items), like the other lists.
// tiptap-markdown only gives bullet and numbered lists the `tight` attribute it writes them by.
const TightTaskList = TaskList.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      tight: {
        default: true,
        parseHTML: (el) => el.getAttribute('data-tight') === 'true' || !el.querySelector('p'),
        renderHTML: (attrs) => ({ 'data-tight': attrs.tight ? 'true' : null }),
      },
    };
  },
});

const editor = useEditor({
  content: props.modelValue,
  editable: props.editable,
  extensions: [
    // Underline has no Markdown; links show an action bar on tap/click (Ctrl/Cmd+click opens directly)
    StarterKit.configure({ underline: false, link: { openOnClick: false, autolink: true, defaultProtocol: 'https' } }),
    TightTaskList,
    TaskItem.configure({ nested: true }),
    Placeholder.configure({ placeholder: () => t('note.body') }),
    // No HTML in notes: what's stored is plain Markdown, and nothing in it can run in the page
    Markdown.configure({ html: false, tightLists: true, linkify: true, breaks: false, transformPastedText: true, transformCopiedText: true }),
  ],
  editorProps: {
    attributes: { class: 'note-text', spellcheck: 'true' },
    handlePaste(view, event) {
      const files = [...(event.clipboardData?.files || [])];
      if (!files.length) return false;
      emit('files', files);
      return true;
    },
    handleClickOn(view, pos, node, nodePos, event) {
      const link = event.target.closest?.('a[href]');
      if (!link) return false;
      const href = safeHref(link.getAttribute('href') || link.href);
      if (!href) return false;
      if (!view.editable || event.ctrlKey || event.metaKey) {
        window.open(href, '_blank', 'noopener,noreferrer');
        return true;
      }
      activeLink.value = href;
      linkDismissed.value = false;
      return false;
    },
  },
  onSelectionUpdate({ editor: e }) {
    syncLink(e);
  },
  onUpdate({ editor: e }) {
    last = e.storage.markdown.getMarkdown();
    markdown.value = last;
    syncLink(e);
    emit('update:modelValue', last);
  },
});

// A change from elsewhere (another device): show it
watch(() => props.modelValue, (value) => {
  markdown.value = value;
  if (!editor.value || value === last) return;
  last = value;
  editor.value.commands.setContent(value, { emitUpdate: false });
});
watch(() => props.editable, (value) => {
  editor.value?.setEditable(value);
  if (!value) activeLink.value = '';
});

const run = (fn) => fn(editor.value.chain().focus()).run();
const TOOLS = [
  { name: 'bold', icon: 'bold', active: 'bold', run: (c) => c.toggleBold() },
  { name: 'italic', icon: 'italic', active: 'italic', run: (c) => c.toggleItalic() },
  { name: 'strike', icon: 'strike', active: 'strike', run: (c) => c.toggleStrike() },
  { name: 'heading', icon: 'heading', active: ['heading', { level: 2 }], run: (c) => c.toggleHeading({ level: 2 }) },
  { name: 'checklist', icon: 'checklist', active: 'taskList', run: (c) => c.toggleTaskList() },
  { name: 'bullets', icon: 'list', active: 'bulletList', run: (c) => c.toggleBulletList() },
  { name: 'numbers', icon: 'list-ordered', active: 'orderedList', run: (c) => c.toggleOrderedList() },
  { name: 'quote', icon: 'quote', active: 'blockquote', run: (c) => c.toggleBlockquote() },
  { name: 'code', icon: 'code', active: 'codeBlock', run: (c) => c.toggleCodeBlock() },
];
const isActive = (tool) => editor.value?.isActive(...[tool.active].flat());

// Checklist helpers: shown whenever the note contains checklist items
const checks = computed(() => checklistCount(markdown.value));
const canSort = computed(() => Boolean(checks.value?.done && checks.value.done < checks.value.total && sortCheckedToBottom(markdown.value) !== markdown.value));

function runChecklist(transform, toastKey) {
  if (!editor.value || !props.editable) return;
  const before = editor.value.storage.markdown.getMarkdown();
  const after = transform(before);
  if (after === before) return;
  editor.value.commands.setContent(after);
  if (toastKey) {
    showToast(t(toastKey), {
      label: t('note.undo'),
      run: () => editor.value?.commands.setContent(before),
    });
  }
}

// Focus right away (Tiptap's own focus waits a frame, and the first keys would go elsewhere)
function focus(where = 'end') {
  editor.value?.view.dom.focus();
  editor.value?.commands.focus(where);
}
defineExpose({ focus });
</script>

<template>
  <div class="note-editor">
    <div v-if="tools && editable && editor" class="format-bar" role="toolbar" :aria-label="t('note.format')">
      <button
        v-for="tool in TOOLS"
        :key="tool.name"
        type="button"
        class="icon-btn"
        :class="{ active: isActive(tool) }"
        :aria-label="t(`format.${tool.name}`)"
        :aria-pressed="isActive(tool)"
        :title="t(`format.${tool.name}`)"
        @mousedown.prevent
        @click="run(tool.run)"
      >
        <Icon :name="tool.icon" />
      </button>
    </div>

    <div v-if="activeLink && !linkDismissed" class="link-bar" role="region" :aria-label="t('note.link')">
      <Icon name="external" class="muted" />
      <a :href="activeLink" target="_blank" rel="noopener noreferrer" class="link-url" :title="activeLink">{{ linkLabel }}</a>
      <a :href="activeLink" target="_blank" rel="noopener noreferrer" class="btn small primary">{{ t('files.open') }}</a>
      <button type="button" class="icon-btn link-close" :aria-label="t('close')" :title="t('close')" @mousedown.prevent @click="linkDismissed = true">
        <Icon name="close" />
      </button>
    </div>

    <div v-if="editable && editor && checks?.done" class="checklist-bar" role="toolbar" :aria-label="t('format.checklist')">
      <span class="tag" :class="{ 'all-done': checks.done === checks.total }">
        <Icon name="check" />{{ checks.done }}/{{ checks.total }}
      </span>
      <button
        type="button"
        class="chip"
        :disabled="!checks.done"
        @mousedown.prevent
        @click="runChecklist(uncheckAll, 'checklist.unchecked')"
      >
        <Icon name="restore" />{{ t('checklist.uncheckAll') }}
      </button>
      <button
        type="button"
        class="chip"
        :disabled="!canSort"
        @mousedown.prevent
        @click="runChecklist(sortCheckedToBottom)"
      >
        <Icon name="sort" />{{ t('checklist.sortChecked') }}
      </button>
      <button
        type="button"
        class="chip danger"
        :disabled="!checks.done"
        @mousedown.prevent
        @click="runChecklist(deleteChecked, 'checklist.deleted')"
      >
        <Icon name="trash" />{{ t('checklist.deleteChecked') }}
      </button>
    </div>

    <!-- The empty space under a short note belongs to the text too -->
    <EditorContent :editor="editor" class="note-body" @click.self="focus()" />
  </div>
</template>
