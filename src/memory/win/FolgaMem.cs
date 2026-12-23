// Leitor de memória e processos do folga (C# 5, compilado pelo Add-Type do PowerShell 5.1, sem elevação).
//   read <nomes>       lista memória, pagefile, processos e portas; TSV em UTF-8 na saída.
//   stop <pid:início>… encerra só o processo cujo início confere, conferido no mesmo handle que encerra.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

public static class FolgaMem {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int cls, IntPtr buf, int len, out int ret);
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int cls, IntPtr buf, int len, out int ret);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, IntPtr size, out IntPtr read);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetProcessTimes(IntPtr h, out long create, out long exit, out long kernel, out long user);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool TerminateProcess(IntPtr h, uint code);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder name, ref int size);
  [DllImport("psapi.dll", SetLastError = true)] static extern bool GetPerformanceInfo(out PerfInfo info, int size);
  [DllImport("iphlpapi.dll")] static extern int GetExtendedTcpTable(IntPtr buf, ref int size, bool sort, int family, int cls, int reserved);

  [StructLayout(LayoutKind.Sequential)]
  struct PerfInfo {
    public int cb; public IntPtr CommitTotal, CommitLimit, CommitPeak, PhysicalTotal, PhysicalAvailable, SystemCache,
      KernelTotal, KernelPaged, KernelNonpaged, PageSize; public int Handles, Processes, Threads;
  }

  const uint Terminate = 0x1, VmRead = 0x10, QueryLimited = 0x1000, Synchronize = 0x100000;
  const int StatusMismatch = unchecked((int)0xC0000004);

  class Proc { public int Pid, Parent, Session; public long Start, Commit, Working; public string Name; }

  static TextWriter o;
  static string Clean(string s) {
    if (s == null) return "";
    return s.Replace('\t', ' ').Replace('\r', ' ').Replace('\n', ' ');
  }
  static void Line(params object[] f) { o.Write(string.Join("\t", f)); o.Write('\n'); }

  public static int Run(string[] args) {
    if (IntPtr.Size != 8) return 4;
    using (o = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false))) {
      if (args[0] == "stop") Stop(args); else Read(args[1]);
      Line("E");
    }
    return 0;
  }

  /// O mesmo que Run, devolvendo o texto (para o ajudante residente).
  public static string Capture(string[] args) {
    if (IntPtr.Size != 8) throw new InvalidOperationException("x86");
    using (o = new StringWriter()) {
      if (args[0] == "stop") Stop(args); else Read(args[1]);
      Line("E");
      return o.ToString();
    }
  }

  // Nome amigável por programa: vem do arquivo do executável, que não muda enquanto ele roda.
  static readonly Dictionary<string, string> described = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

  static string Describe(string exe) {
    string d;
    if (exe == null) return null;
    if (described.TryGetValue(exe, out d)) return d;
    try { d = FileVersionInfo.GetVersionInfo(exe).FileDescription; } catch { }
    return described[exe] = d;
  }

  static void Read(string runtimes) {
    PerfInfo pi;
    if (!GetPerformanceInfo(out pi, Marshal.SizeOf(typeof(PerfInfo)))) throw new InvalidOperationException("GetPerformanceInfo");
    long page = (long)pi.PageSize;
    Line("M", (long)pi.PhysicalTotal * page, (long)pi.PhysicalAvailable * page, (long)pi.CommitTotal * page, (long)pi.CommitLimit * page, (long)pi.CommitPeak * page);
    PageFiles(page);

    var names = new HashSet<string>(runtimes.Split(','), StringComparer.OrdinalIgnoreCase);
    var listeners = Ports();
    var groups = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
    var sample = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
    foreach (var p in Processes()) {
      Line("P", p.Pid, p.Parent, p.Start, p.Session, p.Commit, p.Working, Clean(p.Name));
      long sum; groups.TryGetValue(p.Name, out sum); groups[p.Name] = sum + p.Commit;
      if (!sample.ContainsKey(p.Name)) sample[p.Name] = p.Pid;
      if (names.Contains(p.Name)) Details(p.Pid, listeners.Contains(p.Pid));
    }
    // nome amigável (o do próprio programa) só dos grupos maiores
    var top = new List<KeyValuePair<string, long>>(groups);
    top.Sort((a, b) => b.Value.CompareTo(a.Value));
    for (int i = 0; i < top.Count && i < 40; i++) {
      string desc = Describe(ImagePath(sample[top[i].Key]));
      if (!string.IsNullOrEmpty(desc)) Line("D", Clean(top[i].Key), Clean(desc.Trim()));
    }
  }

  static IntPtr Query(int cls) {
    int len = 1 << 20, ret;
    for (;;) {
      IntPtr buf = Marshal.AllocHGlobal(len);
      int st = NtQuerySystemInformation(cls, buf, len, out ret);
      if (st == 0) return buf;
      Marshal.FreeHGlobal(buf);
      if (st != StatusMismatch || len > (1 << 28)) return IntPtr.Zero;
      len *= 2;
    }
  }

  static string Unicode(IntPtr at) {
    int len = (ushort)Marshal.ReadInt16(at);
    IntPtr p = Marshal.ReadIntPtr(at, 8);
    return len == 0 || p == IntPtr.Zero ? "" : Marshal.PtrToStringUni(p, len / 2);
  }

  static List<Proc> Processes() {
    var list = new List<Proc>();
    IntPtr buf = Query(5);
    if (buf == IntPtr.Zero) throw new InvalidOperationException("NtQuerySystemInformation");
    IntPtr e = buf;
    for (;;) {
      int pid = (int)Marshal.ReadInt64(e, 80);
      if (pid != 0) list.Add(new Proc {
        Pid = pid, Parent = (int)Marshal.ReadInt64(e, 88), Start = Marshal.ReadInt64(e, 32), Session = Marshal.ReadInt32(e, 100),
        Working = Marshal.ReadInt64(e, 144), Commit = Marshal.ReadInt64(e, 200), Name = Unicode(new IntPtr(e.ToInt64() + 56))
      });
      int next = Marshal.ReadInt32(e);
      if (next == 0) break;
      e = new IntPtr(e.ToInt64() + next);
    }
    Marshal.FreeHGlobal(buf);
    return list;
  }

  static void PageFiles(long page) {
    IntPtr buf = Query(18);
    if (buf != IntPtr.Zero) {
      IntPtr e = buf;
      for (;;) {
        long total = (uint)Marshal.ReadInt32(e, 4);
        if (total > 0) {
          string name = Unicode(new IntPtr(e.ToInt64() + 16));
          if (name.StartsWith(@"\??\")) name = name.Substring(4);
          Line("G", total * page, (long)(uint)Marshal.ReadInt32(e, 8) * page, (long)(uint)Marshal.ReadInt32(e, 12) * page, Clean(name));
        }
        int next = Marshal.ReadInt32(e);
        if (next == 0) break;
        e = new IntPtr(e.ToInt64() + next);
      }
      Marshal.FreeHGlobal(buf);
    }
    var cfg = Registry.GetValue(@"HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Control\Session Manager\Memory Management", "PagingFiles", null) as string[];
    if (cfg != null) foreach (var s in cfg) if (s.Trim() != "") Line("R", Clean(s));
  }

  static int Port(int raw) { return ((raw & 0xFF) << 8) | ((raw >> 8) & 0xFF); }

  static HashSet<int> Ports() {
    var listen = new SortedDictionary<string, int[]>();
    var open = new Dictionary<string, int>();
    foreach (int family in new[] { 2, 23 }) {
      int size = 0;
      GetExtendedTcpTable(IntPtr.Zero, ref size, false, family, 5, 0);
      size += 16384;
      IntPtr buf = Marshal.AllocHGlobal(size);
      if (GetExtendedTcpTable(buf, ref size, false, family, 5, 0) == 0) {
        int n = Marshal.ReadInt32(buf), row = family == 2 ? 24 : 56;
        for (int i = 0; i < n; i++) {
          int at = 4 + i * row;
          int state = Marshal.ReadInt32(buf, at + (family == 2 ? 0 : 48));
          int port = Port(Marshal.ReadInt32(buf, at + (family == 2 ? 8 : 20)));
          int pid = Marshal.ReadInt32(buf, at + (family == 2 ? 20 : 52));
          string key = pid + ":" + port;
          if (state == 2) listen[key] = new[] { pid, port };
          else if (state == 5) { int c; open.TryGetValue(key, out c); open[key] = c + 1; }
        }
      }
      Marshal.FreeHGlobal(buf);
    }
    var pids = new HashSet<int>();
    foreach (var kv in listen) {
      int c; open.TryGetValue(kv.Key, out c);
      Line("L", kv.Value[0], kv.Value[1], c);
      pids.Add(kv.Value[0]);
    }
    return pids;
  }

  static string ImagePath(int pid) {
    IntPtr h = OpenProcess(QueryLimited, false, pid);
    if (h == IntPtr.Zero) return null;
    try {
      var sb = new StringBuilder(1024); int n = sb.Capacity;
      return QueryFullProcessImageName(h, 0, sb, ref n) ? sb.ToString() : null;
    } finally { CloseHandle(h); }
  }

  static void Details(int pid, bool cwd) {
    IntPtr h = OpenProcess(QueryLimited | (cwd ? VmRead : 0), false, pid);
    if (h == IntPtr.Zero) return;
    try {
      Line("C", pid, Clean(ImagePath(pid)), cwd ? Clean(CurrentDir(h)) : "", cwd && FromClaude(h) ? 1 : 0, Clean(CommandLine(h)));
    } finally { CloseHandle(h); }
  }

  static string CommandLine(IntPtr h) {
    int len = 70000, ret;
    IntPtr buf = Marshal.AllocHGlobal(len);
    try { return NtQueryInformationProcess(h, 60, buf, len, out ret) == 0 ? Unicode(buf) : ""; }
    finally { Marshal.FreeHGlobal(buf); }
  }

  static byte[] Mem(IntPtr h, long at, int n) {
    var b = new byte[n]; IntPtr got;
    return at != 0 && ReadProcessMemory(h, new IntPtr(at), b, new IntPtr(n), out got) && got.ToInt64() == n ? b : null;
  }

  // PEB -> ProcessParameters (só leitura)
  static long Parameters(IntPtr h) {
    int ret; IntPtr pbi = Marshal.AllocHGlobal(48);
    try {
      if (NtQueryInformationProcess(h, 0, pbi, 48, out ret) != 0) return 0;
      var b = Mem(h, Marshal.ReadInt64(pbi, 8) + 0x20, 8);
      return b == null ? 0 : BitConverter.ToInt64(b, 0);
    } finally { Marshal.FreeHGlobal(pbi); }
  }

  static string CurrentDir(IntPtr h) {
    long at = Parameters(h);
    var b = at == 0 ? null : Mem(h, at + 0x38, 16);
    if (b == null) return "";
    int len = BitConverter.ToUInt16(b, 0);
    b = len == 0 ? null : Mem(h, BitConverter.ToInt64(b, 8), len);
    return b == null ? "" : Encoding.Unicode.GetString(b);
  }

  // O Claude Code marca o ambiente do que abre com CLAUDECODE. Só o sim ou não sai daqui, nunca o ambiente.
  static bool FromClaude(IntPtr h) {
    long at = Parameters(h);
    var ptr = at == 0 ? null : Mem(h, at + 0x80, 8);
    var size = at == 0 ? null : Mem(h, at + 0x3F0, 8);
    if (ptr == null || size == null) return false;
    long n = BitConverter.ToInt64(size, 0);
    if (n <= 0 || n > 1 << 20) return false;
    var env = Mem(h, BitConverter.ToInt64(ptr, 0), (int)n);
    return env != null && ("\0" + Encoding.Unicode.GetString(env)).IndexOf("\0CLAUDECODE=", StringComparison.OrdinalIgnoreCase) >= 0;
  }

  static void Stop(string[] args) {
    for (int i = 1; i < args.Length; i++) {
      var f = args[i].Split(':');
      Line("S", f[0], StopOne(int.Parse(f[0]), long.Parse(f[1])));
    }
  }

  static string StopOne(int pid, long start) {
    IntPtr h = OpenProcess(Terminate | QueryLimited | Synchronize, false, pid);
    if (h == IntPtr.Zero) return Marshal.GetLastWin32Error() == 87 ? "gone" : "denied";
    try {
      long create, a, b, c;
      if (!GetProcessTimes(h, out create, out a, out b, out c)) return "failed";
      if (create != start) return "changed";
      if (WaitForSingleObject(h, 0) == 0) return "gone";
      if (!TerminateProcess(h, 1)) return Marshal.GetLastWin32Error() == 5 ? "denied" : "failed";
      return WaitForSingleObject(h, 5000) == 0 ? "done" : "failed";
    } finally { CloseHandle(h); }
  }
}
