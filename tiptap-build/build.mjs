import esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";

const repoRoot = path.resolve(process.cwd(), "..");
const outFile = path.join(repoRoot, "assets", "tiptap", "tiptap-bundle.js");
fs.mkdirSync(path.dirname(outFile), { recursive: true });

const entryCode = `
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Paragraph from "@tiptap/extension-paragraph";
import Heading from "@tiptap/extension-heading";
import BulletList from "@tiptap/extension-bullet-list";
import OrderedList from "@tiptap/extension-ordered-list";
import Underline from "@tiptap/extension-underline";
import Strike from "@tiptap/extension-strike";
import TextStyle from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import Table from "@tiptap/extension-table";
import TableRow from "@tiptap/extension-table-row";
import TableHeader from "@tiptap/extension-table-header";
import TableCell from "@tiptap/extension-table-cell";

const modules = {
  Editor,
  StarterKit,
  Paragraph,
  Heading,
  BulletList,
  OrderedList,
  Underline,
  Strike,
  TextStyle,
  Color,
  Highlight,
  TextAlign,
  Table,
  TableRow,
  TableHeader,
  TableCell
};

window.PortalTiptapBundle = {
  async getModules() {
    return modules;
  }
};
window.dispatchEvent(new CustomEvent("portal:tiptap-bundle-ready"));
`;

const entryFile = path.join(process.cwd(), ".entry.mjs");
fs.writeFileSync(entryFile, entryCode, "utf8");

try {
  await esbuild.build({
    entryPoints: [entryFile],
    bundle: true,
    format: "iife",
    minify: true,
    outfile: outFile,
    logLevel: "info"
  });
} finally {
  if (fs.existsSync(entryFile)) fs.unlinkSync(entryFile);
}
