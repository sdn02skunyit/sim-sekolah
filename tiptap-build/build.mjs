import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(process.cwd(), "..");
const outFile = path.join(repoRoot, "assets", "tiptap", "tiptap-bundle.js");
fs.mkdirSync(path.dirname(outFile), { recursive: true });

const entryCode = `
import { Editor, Extension, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Paragraph from "@tiptap/extension-paragraph";
import Heading from "@tiptap/extension-heading";
import BulletList from "@tiptap/extension-bullet-list";
import OrderedList from "@tiptap/extension-ordered-list";
import Underline from "@tiptap/extension-underline";
import Strike from "@tiptap/extension-strike";
import Superscript from "@tiptap/extension-superscript";
import Subscript from "@tiptap/extension-subscript";
import TextStyle from "@tiptap/extension-text-style";
import FontFamily from "@tiptap/extension-font-family";
import Color from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import Table from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableHeader from "@tiptap/extension-table-header";
import TableCell from "@tiptap/extension-table-cell";

const LineHeight = Extension.create({
  name: "lineHeight",
  addOptions() {
    return {
      types: ["paragraph", "heading"],
      defaultLineHeight: "1.5"
    };
  },
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (element) => element.style.lineHeight || null,
            renderHTML: (attributes) => {
              if (!attributes.lineHeight) return {};
              return { style: \`line-height: \${attributes.lineHeight}\` };
            }
          }
        }
      }
    ];
  },
  addCommands() {
    return {
      setLineHeight:
        (lineHeight) =>
        ({ commands }) =>
          this.options.types.every((type) => commands.updateAttributes(type, { lineHeight })),
      unsetLineHeight:
        () =>
        ({ commands }) =>
          this.options.types.every((type) => commands.resetAttributes(type, "lineHeight"))
    };
  }
});

const modules = {
  Editor,
  Extension,
  Node,
  StarterKit,
  Paragraph,
  Heading,
  BulletList,
  OrderedList,
  Underline,
  Strike,
  Superscript,
  Subscript,
  TextStyle,
  FontFamily,
  Color,
  Highlight,
  TextAlign,
  Table,
  TableRow,
  TableHeader,
  TableCell,
  LineHeight
};

window.PortalTiptapBundle = {
  async getModules() {
    return modules;
  }
};
window.__PORTAL_TIPTAP_BUNDLE_READY__ = true;
window.dispatchEvent(new CustomEvent("portal:tiptap-bundle-ready"));
`;

const entryFile = path.join(process.cwd(), ".entry.mjs");
fs.writeFileSync(entryFile, entryCode, "utf8");

try {
  await esbuild.build({
    entryPoints: [entryFile],
    bundle: true,
    format: "iife",
    target: ["es2020"],
    minify: true,
    outfile: outFile,
    logLevel: "info"
  });
} finally {
  if (fs.existsSync(entryFile)) fs.unlinkSync(entryFile);
}
