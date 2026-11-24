"use client";

import React, { useState, useEffect, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  FolderGit2,
  RefreshCw,
  Send,
  Trash2,
  ChevronDown,
  ChevronRight,
  Database,
  Code2,
  Search,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  FolderPlus,
} from "lucide-react";

type ProjectInfo = {
  name: string;
  vectorCount: number;
};

type CitedSource = {
  filePath: string;
  startLine: number;
  content: string;
};

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  rewrittenQuery?: string;
  sources?: CitedSource[];
};

export default function CodeawareChatPage() {
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [selectedProject, setSelectedProject] = useState<string>("codeaware");
  const [loadingProjects, setLoadingProjects] = useState<boolean>(true);

  // Chat state
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputQuestion, setInputQuestion] = useState<string>("");
  const [isAsking, setIsAsking] = useState<boolean>(false);
  const [expandedSources, setExpandedSources] = useState<Record<string, boolean>>({});

  // Indexing form state
  const [indexDir, setIndexDir] = useState<string>(".");
  const [indexProject, setIndexProject] = useState<string>("");
  const [isIndexing, setIsIndexing] = useState<boolean>(false);
  const [indexStatus, setIndexStatus] = useState<{
    type: "success" | "error" | "info";
    message: string;
  } | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Load project namespaces on mount
  const fetchProjects = async () => {
    setLoadingProjects(true);
    try {
      const res = await fetch("/api/projects");
      const data = await res.json();
      if (data.success && Array.isArray(data.projects)) {
        setProjects(data.projects);
        if (data.projects.length > 0) {
          const names = data.projects.map((p: ProjectInfo) => p.name);
          if (!names.includes(selectedProject)) {
            setSelectedProject(names.includes("codeaware") ? "codeaware" : names[0]);
          }
        }
      }
    } catch (err: unknown) {
      console.error("Failed to load projects:", err);
    } finally {
      setLoadingProjects(false);
    }
  };

  useEffect(() => {
    fetchProjects();
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isAsking]);

  const toggleSource = (msgId: string) => {
    setExpandedSources((prev) => ({
      ...prev,
      [msgId]: !prev[msgId],
    }));
  };

  const handleClearChat = () => {
    setMessages([]);
    setExpandedSources({});
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = inputQuestion.trim();
    if (!q || isAsking) return;

    const userMsg: Message = {
      id: `user-${Date.now()}`,
      role: "user",
      content: q,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInputQuestion("");
    setIsAsking(true);

    try {
      // Build history of previous turns (excluding current user message)
      const historyPayload = messages.map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: q,
          project: selectedProject,
          history: historyPayload,
        }),
      });

      const data = await res.json();
      if (data.success) {
        const assistantMsg: Message = {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          content: data.answer,
          rewrittenQuery: data.rewrittenQuery !== q ? data.rewrittenQuery : undefined,
          sources: data.sources,
        };
        setMessages((prev) => [...prev, assistantMsg]);
      } else {
        const errorMsg: Message = {
          id: `assistant-err-${Date.now()}`,
          role: "assistant",
          content: `⚠️ **Error querying codebase:** ${data.error || "Unknown error"}`,
        };
        setMessages((prev) => [...prev, errorMsg]);
      }
    } catch (err: unknown) {
      const errorMsg: Message = {
        id: `assistant-err-${Date.now()}`,
        role: "assistant",
        content: `⚠️ **Request failed:** ${err instanceof Error ? err.message : String(err)}`,
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsAsking(false);
      setTimeout(() => textareaRef.current?.focus(), 50);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleIndexSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const dir = indexDir.trim();
    const proj = (indexProject.trim() || selectedProject || "default").trim();
    if (!dir) return;

    setIsIndexing(true);
    setIndexStatus({
      type: "info",
      message: `Scanning and indexing "${dir}" into namespace "${proj}"...`,
    });

    try {
      const res = await fetch("/api/index", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ directoryPath: dir, project: proj }),
      });
      const data = await res.json();

      if (data.success) {
        setIndexStatus({
          type: "success",
          message: `Indexed ${data.filesIndexed} file(s) and ${data.chunksIndexed} chunk(s) into "${proj}"!`,
        });
        setSelectedProject(proj);
        fetchProjects();
      } else {
        setIndexStatus({
          type: "error",
          message: data.error || "Indexing failed",
        });
      }
    } catch (err: unknown) {
      setIndexStatus({
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsIndexing(false);
    }
  };

  return (
    <div className="flex h-screen bg-zinc-950 text-zinc-100 font-sans overflow-hidden">
      {/* LEFT SIDEBAR */}
      <aside className="w-80 border-r border-zinc-800 bg-zinc-900/50 flex flex-col justify-between shrink-0">
        <div className="flex flex-col h-full overflow-y-auto">
          {/* Header Brand */}
          <div className="p-4 border-b border-zinc-800 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                <Code2 className="w-5 h-5" />
              </div>
              <div>
                <h1 className="font-semibold text-sm tracking-tight text-zinc-100">Codeaware</h1>
                <p className="text-[11px] text-zinc-400">Codebase Intelligence</p>
              </div>
            </div>
            <button
              onClick={fetchProjects}
              title="Refresh project namespaces"
              className="p-1.5 rounded-md hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 transition"
            >
              <RefreshCw className={`w-4 h-4 ${loadingProjects ? "animate-spin" : ""}`} />
            </button>
          </div>

          {/* Project Namespace Selector */}
          <div className="p-4 border-b border-zinc-800">
            <label className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2 flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5" />
              Active Project Namespace
            </label>
            <div className="space-y-1.5 mt-2">
              {projects.length === 0 ? (
                <p className="text-xs text-zinc-500 py-1">No namespaces found.</p>
              ) : (
                projects.map((proj) => (
                  <button
                    key={proj.name}
                    onClick={() => setSelectedProject(proj.name)}
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between transition ${
                      selectedProject === proj.name
                        ? "bg-emerald-500/15 border border-emerald-500/30 text-emerald-300"
                        : "hover:bg-zinc-800/60 text-zinc-300 border border-transparent"
                    }`}
                  >
                    <span className="truncate">{proj.name}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 font-mono">
                      {proj.vectorCount} vectors
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Index Local Folder Form */}
          <div className="p-4 flex-1">
            <div className="flex items-center gap-1.5 mb-3 text-xs font-semibold uppercase tracking-wider text-zinc-400">
              <FolderPlus className="w-3.5 h-3.5" />
              Index Local Folder
            </div>
            <form onSubmit={handleIndexSubmit} className="space-y-3">
              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">Directory Path</label>
                <input
                  type="text"
                  value={indexDir}
                  onChange={(e) => setIndexDir(e.target.value)}
                  placeholder="e.g. . or ./sample or ./src"
                  className="w-full px-2.5 py-1.5 bg-zinc-950 border border-zinc-800 rounded-md text-xs text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-emerald-500/50"
                  required
                />
              </div>

              <div>
                <label className="text-[11px] text-zinc-400 block mb-1">Target Project Namespace</label>
                <input
                  type="text"
                  value={indexProject}
                  onChange={(e) => setIndexProject(e.target.value)}
                  placeholder={`Current: ${selectedProject}`}
                  className="w-full px-2.5 py-1.5 bg-zinc-950 border border-zinc-800 rounded-md text-xs text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-emerald-500/50"
                />
              </div>

              <button
                type="submit"
                disabled={isIndexing}
                className="w-full py-2 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-medium text-xs flex items-center justify-center gap-2 transition"
              >
                {isIndexing ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Indexing Codebase...
                  </>
                ) : (
                  <>
                    <FolderGit2 className="w-3.5 h-3.5" />
                    Start Indexing
                  </>
                )}
              </button>

              {indexStatus && (
                <div
                  className={`p-2.5 rounded-md text-xs border ${
                    indexStatus.type === "success"
                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                      : indexStatus.type === "error"
                      ? "bg-rose-500/10 border-rose-500/30 text-rose-300"
                      : "bg-blue-500/10 border-blue-500/30 text-blue-300"
                  }`}
                >
                  <div className="flex items-start gap-1.5">
                    {indexStatus.type === "success" && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
                    {indexStatus.type === "error" && <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
                    {indexStatus.type === "info" && <RefreshCw className="w-4 h-4 shrink-0 mt-0.5 animate-spin" />}
                    <span className="leading-snug">{indexStatus.message}</span>
                  </div>
                </div>
              )}
            </form>
          </div>
        </div>

        {/* Footer info */}
        <div className="p-3 border-t border-zinc-800 text-[11px] text-zinc-500 text-center">
          Pinecone + Groq Llama 3.3 / OSS 120B
        </div>
      </aside>

      {/* MAIN CHAT AREA */}
      <main className="flex-1 flex flex-col h-full bg-zinc-950 overflow-hidden">
        {/* Top Header Bar */}
        <header className="h-14 border-b border-zinc-800 px-6 flex items-center justify-between shrink-0 bg-zinc-950/80 backdrop-blur">
          <div className="flex items-center gap-3">
            <span className="text-xs text-zinc-400 font-medium">Project:</span>
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
              {selectedProject}
            </span>
          </div>

          <button
            onClick={handleClearChat}
            disabled={messages.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900 border border-zinc-800 disabled:opacity-30 transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear Chat
          </button>
        </header>

        {/* Scrollable Message List */}
        <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto my-auto text-zinc-400">
              <div className="p-3 rounded-2xl bg-zinc-900 border border-zinc-800 mb-4 text-emerald-400">
                <Sparkles className="w-8 h-8" />
              </div>
              <h2 className="text-base font-semibold text-zinc-200 mb-1">
                Ask anything about your codebase
              </h2>
              <p className="text-xs text-zinc-500 mb-6">
                Connected to namespace <code className="text-zinc-300 font-mono">{selectedProject}</code>.
                All claims are strictly grounded in retrieved source code lines.
              </p>
              <div className="w-full space-y-2 text-left">
                <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider mb-2">
                  Sample Prompts:
                </p>
                {[
                  "What npm scripts are available in this project?",
                  "How does indexing prevent duplicate vectors?",
                  "Where is the JWT token generated for user authentication?",
                ].map((sample) => (
                  <button
                    key={sample}
                    onClick={() => setInputQuestion(sample)}
                    className="w-full text-xs p-2.5 rounded-lg border border-zinc-800/80 bg-zinc-900/40 hover:bg-zinc-900 hover:border-zinc-700 text-zinc-300 transition text-left"
                  >
                    "{sample}"
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.role === "user" ? "items-end" : "items-start"
                }`}
              >
                {/* Message Header */}
                <span className="text-[11px] font-semibold text-zinc-500 mb-1 px-1">
                  {msg.role === "user" ? "You" : "Codeaware AI"}
                </span>

                {/* Message Bubble */}
                <div
                  className={`max-w-3xl rounded-xl px-4 py-3 text-sm leading-relaxed ${
                    msg.role === "user"
                      ? "bg-emerald-600 text-white rounded-br-none shadow-sm"
                      : "bg-zinc-900 border border-zinc-800 text-zinc-200 rounded-bl-none shadow-sm"
                  }`}
                >
                  {msg.rewrittenQuery && (
                    <div className="mb-2 text-[11px] text-zinc-400 bg-zinc-950/60 px-2 py-1 rounded border border-zinc-800 inline-flex items-center gap-1.5">
                      <Search className="w-3 h-3 text-emerald-400" />
                      <span>
                        Rewritten search: <strong className="text-zinc-300">"{msg.rewrittenQuery}"</strong>
                      </span>
                    </div>
                  )}

                  {msg.role === "user" ? (
                    <div className="whitespace-pre-wrap">{msg.content}</div>
                  ) : (
                    <div className="prose prose-invert prose-sm max-w-none prose-pre:bg-zinc-950 prose-pre:border prose-pre:border-zinc-800">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {msg.content}
                      </ReactMarkdown>
                    </div>
                  )}

                  {/* Expandable Cited Sources under Assistant Messages */}
                  {msg.sources && msg.sources.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-zinc-800/80">
                      <button
                        onClick={() => toggleSource(msg.id)}
                        className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 flex items-center gap-1 transition"
                      >
                        {expandedSources[msg.id] ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                        Cited Code Sources ({msg.sources.length})
                      </button>

                      {expandedSources[msg.id] && (
                        <div className="mt-2.5 space-y-2">
                          {msg.sources.map((src, idx) => (
                            <div
                              key={idx}
                              className="bg-zinc-950 border border-zinc-800 rounded-lg p-2.5 text-xs"
                            >
                              <div className="flex items-center justify-between text-zinc-400 font-mono text-[11px] pb-1.5 border-b border-zinc-800/60 mb-2">
                                <span className="text-zinc-200 font-semibold">{src.filePath}</span>
                                <span className="bg-zinc-900 px-1.5 py-0.5 rounded text-zinc-500">
                                  line {src.startLine}
                                </span>
                              </div>
                              <pre className="font-mono text-[11px] text-zinc-300 overflow-x-auto whitespace-pre-wrap max-h-48 overflow-y-auto bg-black/40 p-2 rounded">
                                {src.content}
                              </pre>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}

          {isAsking && (
            <div className="flex flex-col items-start">
              <span className="text-[11px] font-semibold text-zinc-500 mb-1 px-1">Codeaware AI</span>
              <div className="bg-zinc-900 border border-zinc-800 rounded-xl rounded-bl-none px-4 py-3 flex items-center gap-2 text-zinc-400 text-xs">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400" />
                <span>Searching codebase & generating grounded answer...</span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Bottom Input Box */}
        <footer className="p-4 border-t border-zinc-800 bg-zinc-950/80 backdrop-blur shrink-0">
          <form onSubmit={handleSend} className="max-w-4xl mx-auto flex gap-2">
            <textarea
              ref={textareaRef}
              rows={1}
              value={inputQuestion}
              onChange={(e) => setInputQuestion(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={`Ask a question about ${selectedProject}... (Enter to send, Shift+Enter for newline)`}
              disabled={isAsking}
              className="flex-1 bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-emerald-500/50 resize-none max-h-32 disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={isAsking || !inputQuestion.trim()}
              className="px-4 py-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-30 text-white rounded-xl font-medium text-xs flex items-center justify-center transition shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </footer>
      </main>
    </div>
  );
}
