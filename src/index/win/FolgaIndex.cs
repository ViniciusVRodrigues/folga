// Índice de um volume NTFS (C# 5, compilado pelo Add-Type do PowerShell 5.1, sem elevação). Só lê o disco;
// só grava o próprio arquivo de índice.
//
// Guarda uma linha por pasta (tamanho e data dos arquivos diretos) e, para atualizar, pergunta ao diário de
// mudanças do NTFS (USN) quais pastas mudaram e relê só essas. O diário é lido com
// FSCTL_READ_UNPRIVILEGED_USN_JOURNAL, que não pede administrador e não traz nome de arquivo.
// Se o diário não alcança a última leitura, ou não existe, o volume inteiro é relido.
//
// Regras da varredura: não segue junction nem symlink ("name surrogate"), mas entra em pasta de nuvem;
// hardlink conta uma vez (na pasta mais antiga do índice, ou uma vez por pedido em Sizes).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

public class FolgaIndex
{
    const uint SHARE_ALL = 7, OPEN_EXISTING = 3, BACKUP = 0x02000000, NO_FOLLOW = 0x00200000;
    const uint ATTR_DIR = 0x10, ATTR_REPARSE = 0x400;
    const uint FSCTL_QUERY = 0x900f4, FSCTL_READ = 0x903ab;
    const uint REASON_HARDLINK = 0x10000;
    const int BUF = 256 * 1024, VERSION = 2, TOP = 50;
    const long BIG = 100L * 1024 * 1024;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr sec, uint disp, uint flags, IntPtr tmpl);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetFileInformationByHandleEx(SafeFileHandle h, int cls, IntPtr buf, uint size);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetFileInformationByHandle(SafeFileHandle h, IntPtr buf);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool DeviceIoControl(SafeFileHandle h, uint code, byte[] inp, int inLen, byte[] outp, int outLen, out int ret, IntPtr ov);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr FindFirstFileNameW(string file, uint flags, ref uint len, StringBuilder name);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool FindNextFileNameW(IntPtr h, ref uint len, StringBuilder name);
    [DllImport("kernel32.dll")]
    static extern bool FindClose(IntPtr h);

    // Nomes repetidos (node_modules, src, dist...) dividem a mesma string.
    Dictionary<string, string> names = new Dictionary<string, string>();
    string Same(string s) { string o; if (names.TryGetValue(s, out o)) return o; names[s] = s; return s; }

    // ---------- dados: uma posição por pasta; o pai sempre vem antes do filho ----------
    int n;
    long[] frn, mtime, size, alloc, newest;
    int[] parent, files;
    string[] name;
    byte[] flag; // 1 = sem acesso, 2 = removida
    Dictionary<long, int> byFrn = new Dictionary<long, int>();
    List<FileRec> special = new List<FileRec>(); // arquivos grandes, dumps e modelos
    Dictionary<long, List<Link>> links = new Dictionary<long, List<Link>>(); // só arquivos com mais de um nome
    long journalId, nextUsn, builtAt;

    // ---------- derivados, refeitos a cada atualização ----------
    long[] tSize, tAlloc;
    int[] tFiles, tDirs, firstChild, nextSibling;
    int[] tLinks; // quantos nomes repetidos há na pasta e embaixo dela

    public readonly string Root; // "C:\" (ou uma pasta, nos testes), sempre com a barra no fim
    readonly string file;
    readonly int threads;
    readonly object grow = new object();
    long cFiles, cDirs, cBytes, cNoAccess;
    volatile string current = "";
    volatile bool stop;

    class FileRec { public int Dir; public string Name; public long Size, Alloc, Mtime; }
    class Link { public int Dir; public long Size, Alloc; }
    class Job { public int Dir; public string Path; public bool Root; }
    class Kid { public string Name; public long Frn, Mtime; }
    struct Seen { public long Fid, Size, Alloc; public int Dir; public string Name; }
    class Listing
    {
        public int Dir; public string Path; public bool Gone, NoAccess;
        public long Mtime, Size, Alloc, Newest; public int Files;
        public List<Kid> Kids = new List<Kid>();
        public List<FileRec> Special = new List<FileRec>();
        public List<Seen> All; public List<FileRec> Names;
    }

    FolgaIndex(string root, string file, int threads) { Root = root; this.file = file; this.threads = threads; Reserve(1024); }

    void Reserve(int cap)
    {
        frn = new long[cap]; mtime = new long[cap]; size = new long[cap]; alloc = new long[cap]; newest = new long[cap];
        parent = new int[cap]; files = new int[cap]; name = new string[cap]; flag = new byte[cap];
    }

    int Add(int par, string nm, long id, long mt)
    {
        lock (grow)
        {
            if (n == frn.Length)
            {
                int c = n * 2;
                Array.Resize(ref frn, c); Array.Resize(ref mtime, c); Array.Resize(ref size, c); Array.Resize(ref alloc, c); Array.Resize(ref newest, c);
                Array.Resize(ref parent, c); Array.Resize(ref files, c); Array.Resize(ref name, c); Array.Resize(ref flag, c);
            }
            frn[n] = id; mtime[n] = mt; parent[n] = par; name[n] = Same(nm);
            byFrn[id] = n;
            return n++;
        }
    }

    static string Long(string p) { return p.StartsWith(@"\\?\") ? p : @"\\?\" + p; }
    static long Ms(long ft) { return ft <= 0 ? 0 : (ft - 116444736000000000L) / 10000; }
    static string Join(string dir, string nm) { return dir.EndsWith("\\") ? dir + nm : dir + "\\" + nm; }
    static bool Bit(byte f, int b) { return (f & b) != 0; }

    static bool IsSpecial(string nm, long sz)
    {
        if (sz >= BIG) return true;
        int dot = nm.LastIndexOf('.');
        if (dot < 0 || nm.Length - dot > 12) return false;
        switch (nm.Substring(dot).ToLowerInvariant()) { case ".hprof": case ".dmp": case ".gguf": case ".safetensors": return true; }
        return false;
    }

    string PathOf(int i)
    {
        var parts = new List<string>();
        for (; i > 0; i = parent[i]) parts.Add(name[i]);
        parts.Reverse();
        return parts.Count == 0 && Root.Length > 3 ? Root.TrimEnd('\\') : Root + string.Join("\\", parts.ToArray());
    }

    // ---------- leitura de uma pasta ----------
    Listing ReadDir(int dir, string path, bool isRoot, IntPtr buf, bool all, bool names)
    {
        var r = new Listing { Dir = dir, Path = path };
        if (all) r.All = new List<Seen>();
        else if (names) r.Names = new List<FileRec>();
        using (var h = CreateFileW(Long(path), 0x100001, SHARE_ALL, IntPtr.Zero, OPEN_EXISTING, BACKUP | (isRoot ? 0 : NO_FOLLOW), IntPtr.Zero))
        {
            if (h.IsInvalid) { int e = Marshal.GetLastWin32Error(); r.Gone = e == 2 || e == 3; r.NoAccess = !r.Gone; return r; }
            if (GetFileInformationByHandle(h, buf)) r.Mtime = Ms(((long)(uint)Marshal.ReadInt32(buf, 24) << 32) | (uint)Marshal.ReadInt32(buf, 20));
            int cls = 11; // FileIdBothDirectoryRestartInfo, depois FileIdBothDirectoryInfo
            while (!stop)
            {
                if (!GetFileInformationByHandleEx(h, cls, buf, BUF)) { if (Marshal.GetLastWin32Error() != 18) r.NoAccess = true; break; }
                cls = 10;
                int off = 0;
                while (true)
                {
                    IntPtr e = IntPtr.Add(buf, off);
                    int next = Marshal.ReadInt32(e, 0);
                    uint attr = (uint)Marshal.ReadInt32(e, 56), tag = (uint)Marshal.ReadInt32(e, 64);
                    int len = Marshal.ReadInt32(e, 60) / 2;
                    bool dot = len <= 2 && Marshal.ReadInt16(e, 104) == '.' && (len == 1 || Marshal.ReadInt16(e, 106) == '.');
                    if (!dot && !((attr & ATTR_REPARSE) != 0 && (tag & 0x20000000) != 0))
                    {
                        string nm = Marshal.PtrToStringUni(IntPtr.Add(e, 104), len);
                        long mt = Ms(Marshal.ReadInt64(e, 24)), id = Marshal.ReadInt64(e, 96);
                        if ((attr & ATTR_DIR) != 0) r.Kids.Add(new Kid { Name = nm, Frn = id, Mtime = mt });
                        else
                        {
                            long sz = Marshal.ReadInt64(e, 40), al = Marshal.ReadInt64(e, 48);
                            r.Files++; r.Size += sz; r.Alloc += al;
                            if (mt > r.Newest) r.Newest = mt;
                            if (IsSpecial(nm, sz)) r.Special.Add(new FileRec { Dir = dir, Name = nm, Size = sz, Alloc = al, Mtime = mt });
                            if (all) r.All.Add(new Seen { Fid = id, Size = sz, Alloc = al, Dir = dir, Name = names ? nm : null });
                            else if (names) r.Names.Add(new FileRec { Dir = dir, Name = nm, Size = sz, Alloc = al, Mtime = mt });
                        }
                    }
                    if (next == 0) break;
                    off += next;
                }
            }
        }
        return r;
    }

    void Store(Listing r)
    {
        int d = r.Dir;
        lock (grow)
        {
            files[d] = r.Files; size[d] = r.Size; alloc[d] = r.Alloc; newest[d] = r.Newest;
            flag[d] = (byte)(r.NoAccess ? 1 : 0);
            if (r.Mtime > 0) mtime[d] = r.Mtime;
            special.AddRange(r.Special);
        }
    }

    delegate void Work(IntPtr buf);

    static void Parallel(int count, Work work)
    {
        var ts = new Thread[count];
        for (int i = 0; i < count; i++)
        {
            ts[i] = new Thread(delegate()
            {
                IntPtr buf = Marshal.AllocHGlobal(BUF);
                try { work(buf); } finally { Marshal.FreeHGlobal(buf); }
            });
            ts[i].IsBackground = true;
            ts[i].Start();
        }
        foreach (var t in ts) t.Join();
    }

    /// Lê, em paralelo, as pastas de `start` e tudo o que há embaixo. Devolve os arquivos vistos.
    List<List<Seen>> Walk(List<Job> start, bool names)
    {
        var queue = new Stack<Job>(start);
        int busy = 0;
        var all = new List<List<Seen>>();
        Parallel(start.Count < 4 && start[0].Dir != 0 ? Math.Min(4, threads) : threads, delegate(IntPtr buf)
        {
            var mine = new List<Seen>();
            while (true)
            {
                Job j;
                lock (queue)
                {
                    while (queue.Count == 0 && busy > 0 && !stop) Monitor.Wait(queue);
                    if (stop || queue.Count == 0) { Monitor.PulseAll(queue); break; }
                    j = queue.Pop(); busy++;
                }
                var kids = new List<Job>();
                try
                {
                    current = j.Path;
                    var r = ReadDir(j.Dir, j.Path, j.Root, buf, true, names);
                    Store(r);
                    mine.AddRange(r.All);
                    foreach (var k in r.Kids) kids.Add(new Job { Dir = Add(j.Dir, k.Name, k.Frn, k.Mtime), Path = Join(j.Path, k.Name) });
                    Interlocked.Add(ref cFiles, r.Files); Interlocked.Add(ref cBytes, r.Size); Interlocked.Add(ref cDirs, r.Kids.Count);
                    if (r.NoAccess) Interlocked.Increment(ref cNoAccess);
                }
                catch { lock (grow) flag[j.Dir] = 1; }
                lock (queue) { foreach (var k in kids) queue.Push(k); busy--; Monitor.PulseAll(queue); }
            }
            lock (all) all.Add(mine);
        });
        return all;
    }

    List<Listing> Relist(HashSet<int> dirs)
    {
        var list = new int[dirs.Count]; dirs.CopyTo(list);
        var res = new Listing[list.Length];
        int at = -1;
        Parallel(Math.Min(threads, 1 + list.Length / 16), delegate(IntPtr buf)
        {
            for (int k; (k = Interlocked.Increment(ref at)) < list.Length; )
            {
                int d = list[k];
                try { res[k] = ReadDir(d, PathOf(d), d == 0, buf, true, true); } catch { res[k] = new Listing { Dir = d, Gone = true }; }
            }
        });
        return new List<Listing>(res);
    }

    // ---------- diário ----------
    SafeFileHandle OpenVolume() { return CreateFileW(@"\\.\" + Root.Substring(0, 2), 0x20 /* FILE_TRAVERSE */, SHARE_ALL, IntPtr.Zero, OPEN_EXISTING, 0, IntPtr.Zero); }

    bool QueryJournal(out long id, out long first, out long next)
    {
        id = first = next = 0;
        using (var h = OpenVolume())
        {
            var o = new byte[80]; int r;
            if (h.IsInvalid || !DeviceIoControl(h, FSCTL_QUERY, null, 0, o, o.Length, out r, IntPtr.Zero)) return false;
            id = BitConverter.ToInt64(o, 0); first = BitConverter.ToInt64(o, 8); next = BitConverter.ToInt64(o, 16);
            return true;
        }
    }

    /// Pastas que mudaram desde `pos`. false = o diário não cobre o período.
    bool Changes(long pos, HashSet<long> dirs, HashSet<long> linked)
    {
        List<Link> known;
        using (var h = OpenVolume())
        {
            if (h.IsInvalid) return false;
            var inp = new byte[40]; var o = new byte[1 << 20]; int r;
            BitConverter.GetBytes(0xFFFFFFFFu).CopyTo(inp, 8);
            BitConverter.GetBytes(journalId).CopyTo(inp, 32);
            while (true)
            {
                BitConverter.GetBytes(pos).CopyTo(inp, 0);
                if (!DeviceIoControl(h, FSCTL_READ, inp, inp.Length, o, o.Length, out r, IntPtr.Zero)) return false;
                long np = BitConverter.ToInt64(o, 0);
                for (int off = 8; off < r; )
                {
                    long f = BitConverter.ToInt64(o, off + 8);
                    dirs.Add(BitConverter.ToInt64(o, off + 16));
                    // arquivo com mais de um nome: o tamanho mudou em todas as pastas dele
                    if (links.TryGetValue(f, out known)) foreach (var k in known) if (!Bit(flag[k.Dir], 2)) dirs.Add(frn[k.Dir]);
                    if ((BitConverter.ToUInt32(o, off + 40) & REASON_HARDLINK) != 0) linked.Add(f);
                    off += BitConverter.ToInt32(o, off);
                }
                if (r <= 8 || np == pos) { nextUsn = np; return true; }
                pos = np;
            }
        }
    }

    // ---------- construir e atualizar ----------
    void Build()
    {
        long id, first, next;
        bool hasJournal = QueryJournal(out id, out first, out next); // antes de ler: o que mudar durante a leitura entra na próxima
        journalId = hasJournal ? id : 0; nextUsn = next;
        n = 0; Add(-1, "", 0, 0);
        RootFrn();
        var seen = Walk(new List<Job> { new Job { Dir = 0, Path = Root, Root = true } }, false);
        if (stop) return;
        // arquivos com mais de um nome: o mesmo número aparece mais de uma vez
        int total = 0;
        foreach (var l in seen) total += l.Count;
        var ids = new long[total]; var pos = new long[total];
        int at = 0;
        for (int l = 0; l < seen.Count; l++) for (int i = 0; i < seen[l].Count; i++) { ids[at] = seen[l][i].Fid; pos[at++] = ((long)l << 32) | (uint)i; }
        Array.Sort(ids, pos);
        for (int i = 1; i < total; i++)
        {
            if (ids[i] != ids[i - 1] || ids[i] == 0) continue;
            List<Link> l;
            if (!links.TryGetValue(ids[i], out l)) { links[ids[i]] = l = new List<Link>(); AddLink(l, seen[(int)(pos[i - 1] >> 32)][(int)pos[i - 1]]); }
            AddLink(l, seen[(int)(pos[i] >> 32)][(int)pos[i]]);
        }
        names = new Dictionary<string, string>();
        builtAt = DateTime.UtcNow.ToFileTimeUtc();
        Totals();
    }

    /// Monta o índice com o que o leitor elevado (FolgaMft.cs) manda pelo pipe.
    void Receive(BinaryReader r)
    {
        for (byte k; (k = r.ReadByte()) != 3; )
        {
            if (k != 2 || stop) throw new IOException("leitor");
            cFiles = r.ReadInt64(); cDirs = r.ReadInt64(); cBytes = r.ReadInt64();
        }
        int m = r.ReadInt32();
        var no = new int[m]; var up = new int[m]; var id = new long[m]; var mt = new long[m]; var fs = new int[m]; var sz = new long[m]; var al = new long[m]; var nw = new long[m]; var nm = new string[m];
        var at = new Dictionary<int, int>(m);
        for (int i = 0; i < m; i++)
        {
            no[i] = r.ReadInt32(); up[i] = r.ReadInt32(); id[i] = r.ReadInt64(); mt[i] = r.ReadInt64(); fs[i] = r.ReadInt32(); sz[i] = r.ReadInt64(); al[i] = r.ReadInt64(); nw[i] = r.ReadInt64();
            nm[i] = Same(ReadText(r)); at[no[i]] = i;
        }
        var first = new int[m]; var next = new int[m]; int top = -1;
        for (int i = 0; i < m; i++) first[i] = -1;
        for (int i = 0; i < m; i++)
        {
            int p;
            if (up[i] < 0) top = i; else if (at.TryGetValue(up[i], out p) && p != i) { next[i] = first[p]; first[p] = i; }
        }
        if (top < 0) throw new IOException("sem raiz");
        n = 0; Reserve(Math.Max(1024, m + m / 32));
        var place = new Dictionary<int, int>(m); // número na tabela do NTFS -> posição aqui
        var todo = new Stack<KeyValuePair<int, int>>(); todo.Push(new KeyValuePair<int, int>(top, -1));
        while (todo.Count > 0)
        {
            var j = todo.Pop(); int i = j.Key;
            int d = Add(j.Value, j.Value < 0 ? "" : nm[i], id[i], mt[i]);
            files[d] = fs[i]; size[d] = sz[i]; alloc[d] = al[i]; newest[d] = nw[i]; place[no[i]] = d;
            for (int c = first[i]; c >= 0; c = next[c]) todo.Push(new KeyValuePair<int, int>(c, d));
        }
        for (int c = r.ReadInt32(); c > 0; c--)
        {
            int dir = r.ReadInt32(), d; var f = new FileRec { Name = ReadText(r), Size = r.ReadInt64(), Alloc = r.ReadInt64(), Mtime = r.ReadInt64() };
            if (place.TryGetValue(dir, out d)) { f.Dir = d; special.Add(f); }
        }
        for (int c = r.ReadInt32(); c > 0; c--)
        {
            long fid = r.ReadInt64(), s = r.ReadInt64(), a = r.ReadInt64(); var l = new List<Link>();
            for (int k = r.ReadInt32(); k > 0; k--) { int d; if (place.TryGetValue(r.ReadInt32(), out d)) l.Add(new Link { Dir = d, Size = s, Alloc = a }); }
            if (l.Count > 1) links[fid] = l;
        }
        if (r.ReadByte() != 9) throw new IOException("leitor");
        names = new Dictionary<string, string>();
        builtAt = DateTime.UtcNow.ToFileTimeUtc();
        Totals();
    }

    static string ReadText(BinaryReader r) { return Encoding.Unicode.GetString(r.ReadBytes(r.ReadUInt16() * 2)); }

    void RootFrn()
    {
        IntPtr buf = Marshal.AllocHGlobal(64);
        try
        {
            using (var h = CreateFileW(Long(Root), 0x80, SHARE_ALL, IntPtr.Zero, OPEN_EXISTING, BACKUP, IntPtr.Zero))
                if (!h.IsInvalid && GetFileInformationByHandle(h, buf)) { byFrn.Remove(0); frn[0] = ((long)(uint)Marshal.ReadInt32(buf, 44) << 32) | (uint)Marshal.ReadInt32(buf, 48); byFrn[frn[0]] = 0; }
        }
        finally { Marshal.FreeHGlobal(buf); }
    }

    static void AddLink(List<Link> l, Seen s) { l.Add(new Link { Dir = s.Dir, Size = s.Size, Alloc = s.Alloc }); }

    void Relink(List<Seen> all)
    {
        List<Link> l;
        foreach (var s in all) if (links.TryGetValue(s.Fid, out l)) AddLink(l, s);
    }

    /// Relê só o que o diário apontou. Devolve quantas pastas releu, ou -1 se é preciso reler tudo.
    int Update()
    {
        long id, first, next;
        if (journalId == 0 || !QueryJournal(out id, out first, out next) || id != journalId || nextUsn < first) return -1;
        var changed = new HashSet<long>(); var linked = new HashSet<long>();
        if (!Changes(nextUsn, changed, linked)) return -1;
        builtAt = DateTime.UtcNow.ToFileTimeUtc();
        var todo = new HashSet<int>();
        foreach (var f in changed) { int i; if (byFrn.TryGetValue(f, out i)) todo.Add(i); }
        if (todo.Count == 0) return 0;

        var news = Relist(todo);

        // 1) o que saiu ou foi para outro lugar
        var relisted = new HashSet<int>(); var dead = new HashSet<int>();
        foreach (var r in news)
        {
            if (r.Gone) continue;
            if (r.NoAccess) continue; // leitura pela metade não prova nada: fica o que já se sabia (talvez lido como administrador)
            relisted.Add(r.Dir);
            var still = new HashSet<long>();
            foreach (var k in r.Kids) still.Add(k.Frn);
            for (int c = firstChild[r.Dir]; c >= 0; c = nextSibling[c]) if (!still.Contains(frn[c])) dead.Add(c);
        }
        if (dead.Count > 0)
            for (int i = 1; i < n; i++)
            {
                if (Bit(flag[i], 2) || !(dead.Contains(i) || Bit(flag[parent[i]], 2))) continue;
                flag[i] = 2; files[i] = 0; size[i] = alloc[i] = newest[i] = 0;
                int own; if (byFrn.TryGetValue(frn[i], out own) && own == i) byFrn.Remove(frn[i]);
            }
        special.RemoveAll(delegate(FileRec f) { return Bit(flag[f.Dir], 2) || relisted.Contains(f.Dir); });
        foreach (var l in links.Values) l.RemoveAll(delegate(Link k) { return Bit(flag[k.Dir], 2) || relisted.Contains(k.Dir); });

        // 2) o que ficou e o que chegou
        var fresh = new List<Job>();
        foreach (var r in news)
        {
            if (r.Gone || r.NoAccess || Bit(flag[r.Dir], 2)) continue;
            Store(r);
            if (r.All != null) Relink(r.All);
            foreach (var k in r.Kids)
            {
                int i;
                if (byFrn.TryGetValue(k.Frn, out i) && parent[i] == r.Dir) { name[i] = k.Name; mtime[i] = k.Mtime; }
                else fresh.Add(new Job { Dir = Add(r.Dir, k.Name, k.Frn, k.Mtime), Path = Join(PathOf(r.Dir), k.Name) });
            }
        }
        var seen = new List<List<Seen>>();
        if (fresh.Count > 0) seen = Walk(fresh, linked.Count > 0);
        foreach (var l in seen) Relink(l);
        Totals();
        // 3) arquivo que ganhou ou perdeu um nome: o Windows diz em que pastas ele está
        if (linked.Count > 0)
        {
            foreach (var r in news) if (r.All != null && !Bit(flag[r.Dir], 2)) seen.Add(r.All);
            foreach (var l in seen) foreach (var s in l)
            {
                if (!linked.Remove(s.Fid)) continue;
                var at = new List<Link>();
                foreach (var d in LinkDirs(Join(PathOf(s.Dir), s.Name))) at.Add(new Link { Dir = d, Size = s.Size, Alloc = s.Alloc });
                if (at.Count > 0) links[s.Fid] = at;
            }
            Totals();
        }
        return news.Count;
    }

    List<int> LinkDirs(string path)
    {
        var o = new List<int>();
        uint len = 1024; var sb = new StringBuilder(1024);
        IntPtr h = FindFirstFileNameW(Long(path), 0, ref len, sb);
        if (h == new IntPtr(-1)) return o;
        do
        {
            string p = Root.Substring(0, 2) + sb; // vem sem a unidade
            int i = Find(p.Substring(0, p.LastIndexOf('\\')));
            if (i >= 0) o.Add(i);
            len = 1024; sb = new StringBuilder(1024);
        } while (FindNextFileNameW(h, ref len, sb));
        FindClose(h);
        return o;
    }

    void Totals()
    {
        int m = n;
        if (tSize == null || tSize.Length < m) // reaproveita: são dezenas de MB num disco grande
        {
            int c = m + m / 16;
            tSize = new long[c]; tAlloc = new long[c]; tFiles = new int[c]; tDirs = new int[c]; firstChild = new int[c]; nextSibling = new int[c]; tLinks = new int[c];
        }
        long[] s = tSize, a = tAlloc; int[] fs = tFiles, ds = tDirs, fc = firstChild, ns = nextSibling;
        Array.Clear(ds, 0, m);
        Array.Clear(tLinks, 0, m);
        Array.Copy(size, s, m); Array.Copy(alloc, a, m); Array.Copy(files, fs, m);
        for (int i = 0; i < m; i++) fc[i] = ns[i] = -1;
        foreach (var l in links.Values)
        {
            if (l.Count < 2) continue;
            foreach (var k in l) tLinks[k.Dir]++;
            int own = 0;
            for (int k = 1; k < l.Count; k++) if (l[k].Dir < l[own].Dir) own = k;
            for (int k = 0; k < l.Count; k++) if (k != own) { s[l[k].Dir] -= l[k].Size; a[l[k].Dir] -= l[k].Alloc; fs[l[k].Dir]--; }
        }
        for (int i = m - 1; i > 0; i--)
        {
            if (Bit(flag[i], 2)) continue;
            int p = parent[i];
            s[p] += s[i]; a[p] += a[i]; fs[p] += fs[i]; ds[p] += ds[i] + 1; tLinks[p] += tLinks[i];
            ns[i] = fc[p]; fc[p] = i;
        }
    }

    // ---------- consultas ----------
    bool Holds(string path) { return (path.EndsWith("\\") ? path : path + "\\").StartsWith(Root, StringComparison.OrdinalIgnoreCase); }

    int Find(string path)
    {
        if (!Holds(path)) return -1;
        int at = 0;
        foreach (var part in path.Substring(Math.Min(path.Length, Root.Length)).Split(new[] { '\\', '/' }, StringSplitOptions.RemoveEmptyEntries))
        {
            int c = firstChild[at];
            while (c >= 0 && !string.Equals(name[c], part, StringComparison.OrdinalIgnoreCase)) c = nextSibling[c];
            if (c < 0) return -1;
            at = c;
        }
        return at;
    }

    static string Enc(string s)
    {
        bool bad = s.Length > 0 && s[0] == '=';
        if (!bad) foreach (char c in s) if (c < 0x20) { bad = true; break; }
        return bad ? "=" + Convert.ToBase64String(Encoding.UTF8.GetBytes(s)) : s;
    }

    static void Row(StringBuilder o, params object[] f) { o.Append(string.Join("\t", f)).Append('\n'); }

    /// N = a pasta; D = subpasta; F = um dos maiores arquivos (os arquivos são lidos na hora).
    string Tree(string path)
    {
        int d = Find(path);
        if (d < 0) return "";
        var o = new StringBuilder();
        IntPtr buf = Marshal.AllocHGlobal(BUF);
        Listing r;
        try { r = ReadDir(d, PathOf(d), d == 0, buf, false, true); } finally { Marshal.FreeHGlobal(buf); }
        var fs = r.Names;
        fs.Sort(delegate(FileRec x, FileRec y) { return y.Size.CompareTo(x.Size); });
        long rest = 0;
        for (int i = TOP; i < fs.Count; i++) rest += fs[i].Size;
        Row(o, "N", tSize[d], tAlloc[d], tFiles[d], tDirs[d], Bit(flag[d], 1) ? 1 : 0, mtime[d], Math.Max(0, fs.Count - TOP), rest, Enc(PathOf(d)));
        for (int c = firstChild[d]; c >= 0; c = nextSibling[c])
        {
            int kids = files[c];
            for (int g = firstChild[c]; g >= 0; g = nextSibling[g]) kids++;
            Row(o, "D", tSize[c], tAlloc[c], kids, Bit(flag[c], 1) ? 1 : 0, mtime[c], Enc(name[c]));
        }
        for (int i = 0; i < fs.Count && i < TOP; i++) Row(o, "F", fs[i].Size, fs[i].Alloc, fs[i].Mtime, Enc(fs[i].Name));
        return o.ToString();
    }

    bool Under(int i, int top) { while (i > top) i = parent[i]; return i == top; }

    string Large(string path, long min)
    {
        int d = Find(path);
        if (d < 0) return "";
        var o = new StringBuilder();
        var l = special.FindAll(delegate(FileRec f) { return f.Size >= min && Under(f.Dir, d); });
        l.Sort(delegate(FileRec x, FileRec y) { return y.Size.CompareTo(x.Size); });
        foreach (var f in l) Row(o, "F", f.Size, f.Alloc, f.Mtime, Enc(Join(PathOf(f.Dir), f.Name)));
        return o.ToString();
    }

    /// Tamanho de cada pasta pedida, com hardlink contado uma vez dentro dela. "-" = não está no índice.
    string[] Sizes(string[] paths)
    {
        var at = new int[paths.Length];
        var mark = new Dictionary<int, long[]>(); // tamanho, alocado, arquivos, sem acesso, mais novo
        for (int i = 0; i < paths.Length; i++) { at[i] = Find(paths[i]); if (at[i] >= 0) mark[at[i]] = new long[5]; }
        var st = new Stack<int>();
        foreach (var kv in mark)
        {
            var s = kv.Value;
            st.Push(kv.Key);
            while (st.Count > 0)
            {
                int i = st.Pop();
                s[0] += size[i]; s[1] += alloc[i]; s[2] += files[i]; if (Bit(flag[i], 1)) s[3]++;
                for (int c = firstChild[i]; c >= 0; c = nextSibling[c]) st.Push(c);
            }
            s[4] = mtime[kv.Key];
        }
        bool any = false;
        foreach (int i in mark.Keys) if (tLinks[i] > 1) any = true;
        var hit = new HashSet<int>();
        if (any) foreach (var l in links.Values)
        {
            if (l.Count < 2) continue;
            hit.Clear();
            foreach (var k in l)
                for (int i = k.Dir; i >= 0; i = parent[i])
                {
                    long[] s;
                    if (!mark.TryGetValue(i, out s) || hit.Add(i)) continue;
                    s[0] -= k.Size; s[1] -= k.Alloc; s[2]--;
                }
        }
        var o = new string[paths.Length];
        for (int i = 0; i < o.Length; i++) o[i] = at[i] < 0 ? "-" : "S\t" + string.Join("\t", Array.ConvertAll(mark[at[i]], Convert.ToString));
        return o;
    }

    /// Pastas com nome de artefato sob `path` (sem entrar nelas) e arquivos especiais. A = projeto, nome; F = tamanho, arquivo.
    string Dev(string path, int depth, HashSet<string> artifacts, bool wantDirs)
    {
        int d = Find(path);
        if (d < 0) return "";
        var o = new StringBuilder();
        Row(o, "I"); // está no índice, mesmo sem nada para listar
        var inside = new HashSet<int>();
        var st = new Stack<KeyValuePair<int, int>>(); st.Push(new KeyValuePair<int, int>(d, 0));
        while (st.Count > 0)
        {
            var it = st.Pop();
            inside.Add(it.Key);
            for (int c = firstChild[it.Key]; c >= 0; c = nextSibling[c])
            {
                string nm = name[c];
                if (nm == ".git" || (nm == "node_modules" && !wantDirs)) continue;
                if (wantDirs && artifacts.Contains(nm)) { Row(o, "A", Enc(PathOf(it.Key)), Enc(nm)); continue; }
                if (it.Value < depth) st.Push(new KeyValuePair<int, int>(c, it.Value + 1));
            }
        }
        foreach (var f in special) if (inside.Contains(f.Dir)) Row(o, "F", f.Size, Enc(Join(PathOf(f.Dir), f.Name)));
        return o.ToString();
    }

    /// Data mais recente de cada projeto, fora dos artefatos, até `depth` níveis.
    string Touched(string[] paths, int depth, HashSet<string> artifacts)
    {
        var o = new StringBuilder();
        foreach (var p in paths)
        {
            int d = Find(p);
            if (d < 0) { o.Append("-\n"); continue; }
            long best = 0;
            var st = new Stack<KeyValuePair<int, int>>(); st.Push(new KeyValuePair<int, int>(d, 1));
            while (st.Count > 0)
            {
                var it = st.Pop();
                best = Math.Max(best, newest[it.Key]);
                for (int c = firstChild[it.Key]; c >= 0; c = nextSibling[c])
                {
                    if (name[c] == ".git" || artifacts.Contains(name[c])) continue;
                    best = Math.Max(best, mtime[c]);
                    if (it.Value < depth) st.Push(new KeyValuePair<int, int>(c, it.Value + 1));
                }
            }
            Row(o, "T", best);
        }
        return o.ToString();
    }

    // ---------- arquivo ----------
    void Save()
    {
        // compacta: tira as posições removidas, mantendo o pai antes do filho
        var map = new int[n]; int m = 0;
        for (int i = 0; i < n; i++) map[i] = Bit(flag[i], 2) ? -1 : m++;
        foreach (var old in Directory.GetFiles(Path.GetDirectoryName(file), Path.GetFileName(file) + ".*.tmp")) // gravação interrompida
            if (File.GetLastWriteTimeUtc(old) < DateTime.UtcNow.AddMinutes(-10)) try { File.Delete(old); } catch { }
        string tmp = file + "." + Process.GetCurrentProcess().Id + ".tmp";
        using (var w = new BinaryWriter(new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 20), new UTF8Encoding(false)))
        {
            w.Write(VERSION); w.Write(Root); w.Write(journalId); w.Write(nextUsn); w.Write(builtAt); w.Write(m);
            // coluna por coluna: na abertura cada uma volta com uma cópia só, sem montar linha por linha
            foreach (var col in new Array[] { frn, mtime, size, alloc, newest, files, flag }) Column(w, col, map, m);
            var up = new int[n]; var ids = new int[n];
            var table = new List<string>(); var known = new Dictionary<string, int>();
            for (int i = 0; i < n; i++)
            {
                up[i] = i == 0 || map[i] < 0 ? -1 : map[parent[i]];
                if (map[i] >= 0 && !known.TryGetValue(name[i], out ids[i])) { known[name[i]] = ids[i] = table.Count; table.Add(name[i]); }
            }
            Column(w, up, map, m); Column(w, ids, map, m);
            w.Write(table.Count);
            foreach (var nm in table) WriteName(w, nm);
            w.Write(special.Count);
            foreach (var f in special) { w.Write(map[f.Dir]); WriteName(w, f.Name); w.Write(f.Size); w.Write(f.Alloc); w.Write(f.Mtime); }
            int c = 0;
            foreach (var l in links.Values) if (l.Count > 0) c++;
            w.Write(c);
            foreach (var kv in links)
            {
                if (kv.Value.Count == 0) continue;
                w.Write(kv.Key); w.Write(kv.Value.Count);
                foreach (var k in kv.Value) { w.Write(map[k.Dir]); w.Write(k.Size); w.Write(k.Alloc); }
            }
            w.Write(VERSION);
        }
        if (File.Exists(file)) File.Replace(tmp, file, null); else File.Move(tmp, file);
    }

    /// As posições vivas de uma coluna, em bytes.
    static void Column(BinaryWriter w, Array col, int[] map, int m)
    {
        int width = Buffer.ByteLength(col) / col.Length;
        var o = new byte[m * width];
        for (int i = 0; i < map.Length; )
        {
            if (map[i] < 0) { i++; continue; }
            int from = i;
            while (i < map.Length && map[i] >= 0) i++; // trecho sem buraco vai de uma vez
            Buffer.BlockCopy(col, from * width, o, map[from] * width, (i - from) * width);
        }
        w.Write(o);
    }

    // UTF-16 cru: nome do NTFS pode ter surrogate solto, que o UTF-8 não devolve igual
    static void WriteName(BinaryWriter w, string s) { w.Write((ushort)s.Length); w.Write(Encoding.Unicode.GetBytes(s)); }

    /// Leitor direto do vetor de bytes: o BinaryReader gasta mais tempo que o disco com 400 mil pastas.
    class Bytes
    {
        readonly byte[] b; int p;
        public Bytes(byte[] data) { b = data; }
        public int I() { p += 4; return BitConverter.ToInt32(b, p - 4); }
        public long L() { p += 8; return BitConverter.ToInt64(b, p - 8); }
        public void Column(Array to, int count) { int l = count * (Buffer.ByteLength(to) / to.Length); Buffer.BlockCopy(b, p, to, 0, l); p += l; }
        public string Name() { int l = BitConverter.ToUInt16(b, p); p += 2 + l * 2; return Encoding.Unicode.GetString(b, p - l * 2, l * 2); }
        public string Ascii() { int l = b[p++]; p += l; return Encoding.UTF8.GetString(b, p - l, l); }
    }

    bool Load()
    {
        try
        {
            if (!File.Exists(file)) return false;
            var r = new Bytes(File.ReadAllBytes(file));
            if (r.I() != VERSION || !string.Equals(r.Ascii(), Root, StringComparison.OrdinalIgnoreCase)) return false;
            journalId = r.L(); nextUsn = r.L(); builtAt = r.L();
            int m = r.I();
            Reserve(Math.Max(1024, m + m / 32));
            foreach (var col in new Array[] { frn, mtime, size, alloc, newest, files, flag, parent }) r.Column(col, m);
            var ids = new int[Math.Max(1, m)]; r.Column(ids, m);
            var table = new string[r.I()];
            for (int i = 0; i < table.Length; i++) table[i] = r.Name();
            for (int i = 0; i < m; i++)
            {
                name[i] = table[ids[i]];
                if (parent[i] >= i || (i > 0 && parent[i] < 0)) return false;
            }
            n = m;
            var find = new Dictionary<long, int>(m); var keys = frn;
            var t = new Thread(delegate() { for (int i = 0; i < m; i++) find[keys[i]] = i; });
            t.Start();
            for (int c = r.I(); c > 0; c--)
            {
                var f = new FileRec { Dir = r.I(), Name = r.Name() };
                f.Size = r.L(); f.Alloc = r.L(); f.Mtime = r.L();
                special.Add(f);
            }
            for (int c = r.I(); c > 0; c--)
            {
                long id = r.L(); int k = r.I();
                var l = new List<Link>(k);
                for (; k > 0; k--) l.Add(new Link { Dir = r.I(), Size = r.L(), Alloc = r.L() });
                links[id] = l;
            }
            if (r.I() != VERSION || n == 0) return false;
            r = null;
            Totals();
            t.Join();
            byFrn = find;
            return true;
        }
        catch { return false; } // cortado ou estragado: lê o disco de novo
    }

    // ---------- porta de entrada (um índice por raiz) ----------
    static readonly Dictionary<string, FolgaIndex> open = new Dictionary<string, FolgaIndex>();
    static readonly Dictionary<string, FolgaIndex> building = new Dictionary<string, FolgaIndex>();
    static readonly object gate = new object();

    static string Norm(string root)
    {
        root = Path.GetFullPath(root);
        if (!root.EndsWith("\\")) root += "\\";
        return root.Substring(0, 1).ToUpperInvariant() + root.Substring(1);
    }

    /// Atualiza o índice: "ok pastasRelidas ms", ou "building" (leitura completa em segundo plano).
    /// mode: "auto" lê tudo só se o diário não basta; "full" lê tudo; "delta" nunca lê tudo (responde "stale").
    /// "show": o índice gravado já responde e uma segunda cópia é posta em dia por trás ("building").
    public static string Refresh(string root, string dir, int threads, string mode)
    {
        root = Norm(root);
        bool full = mode == "full";
        string file = Path.Combine(dir, "indice-" + root.TrimEnd('\\').Replace(":", "").Replace('\\', '-').ToLowerInvariant() + ".bin");
        var w = Stopwatch.StartNew();
        lock (gate)
        {
            if (building.ContainsKey(root)) return "building";
            FolgaIndex ix; bool behind = false;
            if (!open.TryGetValue(root, out ix))
            {
                ix = new FolgaIndex(root, file, threads);
                if (!ix.Load()) ix = null;
                else { open[root] = ix; behind = mode == "show"; GC.Collect(); } // velho ou não, serve enquanto o novo é lido
            }
            if (ix != null && !full && !behind)
            {
                try
                {
                    int c = ix.Update();
                    if (c >= 0) return "ok\t" + c + "\t" + w.ElapsedMilliseconds;
                }
                catch { open.Remove(root); } // atualização pela metade não serve
            }
            if (mode == "delta") return "stale";
            var fresh = new FolgaIndex(root, file, threads);
            building[root] = fresh;
            var t = new Thread(delegate()
            {
                bool ok = false;
                if (behind)
                {
                    try { ok = fresh.Load() && fresh.Update() >= 0 && !fresh.stop; } catch { }
                    if (!ok && !fresh.stop) // o diário não alcança: lê tudo
                        lock (gate)
                        {
                            FolgaIndex mine;
                            if (!building.TryGetValue(root, out mine) || mine != fresh) return;
                            building[root] = fresh = new FolgaIndex(root, file, threads);
                        }
                }
                if (!ok) try { fresh.Build(); ok = !fresh.stop; } catch { }
                lock (gate)
                {
                    FolgaIndex now;
                    if (!building.TryGetValue(root, out now) || now != fresh) return; // a leitura como administrador passou à frente
                    building.Remove(root);
                    if (ok) open[root] = fresh;
                    if (ok) try { Directory.CreateDirectory(dir); fresh.Save(); } catch { }
                }
                GC.Collect();
            });
            t.IsBackground = true;
            t.Start();
            return "building";
        }
    }

    static readonly Dictionary<string, FolgaIndex> elevated = new Dictionary<string, FolgaIndex>();

    /// Espera o leitor elevado num pipe de nome sorteado e devolve esse nome. A leitura comum que estiver andando
    /// só para quando o leitor elevado chega: recusar a permissão não faz perder nada.
    public static string Elevated(string root, string dir, int threads)
    {
        root = Norm(root);
        if (root.Length != 3) throw new ArgumentException("so a unidade inteira");
        string file = Path.Combine(dir, "indice-" + root.Substring(0, 1).ToLowerInvariant() + ".bin");
        var bytes = new byte[16];
        using (var g = System.Security.Cryptography.RandomNumberGenerator.Create()) g.GetBytes(bytes);
        string name = "folga-" + BitConverter.ToString(bytes).Replace("-", "");
        var fresh = new FolgaIndex(root, file, threads);
        long id, first, next;
        // A tabela no disco atrasa alguns segundos em relação ao que o Windows já fez: volta um trecho no diário
        // (32 MB) e relê o que mudou nele.
        if (fresh.QueryJournal(out id, out first, out next)) { fresh.journalId = id; fresh.nextUsn = Math.Max(first, next - (32L << 20)); }
        var pipe = new NamedPipeServerStream(name, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 1 << 20, 0);
        lock (gate) elevated[root] = fresh;
        var t = new Thread(delegate()
        {
            bool ok = false, mine = false;
            try
            {
                using (pipe)
                {
                    var c = pipe.BeginWaitForConnection(null, null);
                    while (!c.AsyncWaitHandle.WaitOne(100)) if (fresh.stop) return;
                    pipe.EndWaitForConnection(c);
                    var r = new BinaryReader(new BufferedStream(pipe, 1 << 20), Encoding.Unicode);
                    if (r.ReadByte() != 1) return;
                    lock (gate)
                    {
                        FolgaIndex slow;
                        if (building.TryGetValue(root, out slow)) slow.stop = true;
                        building[root] = fresh; mine = true;
                    }
                    fresh.Receive(r);
                    if (fresh.journalId != 0) fresh.Update();
                    ok = !fresh.stop;
                }
            }
            catch { }
            finally
            {
                lock (gate)
                {
                    FolgaIndex e;
                    if (elevated.TryGetValue(root, out e) && e == fresh) elevated.Remove(root);
                    if (mine) building.Remove(root);
                    if (ok) open[root] = fresh;
                    if (ok) try { Directory.CreateDirectory(dir); fresh.Save(); } catch { }
                }
                GC.Collect();
            }
        });
        t.IsBackground = true;
        t.Start();
        return name;
    }

    /// Permissão recusada ou leitor que não abriu: para de esperar.
    public static string DropElevated(string root)
    {
        FolgaIndex ix;
        lock (gate) if (elevated.TryGetValue(Norm(root), out ix)) ix.stop = true;
        return "";
    }

    /// "building arquivos pastas bytes semAcesso atual anteriorEmDiaAte" | "ready arquivos pastas bytes semAcesso emDiaAte" | "none"
    public static string Status(string root)
    {
        FolgaIndex ix, old;
        root = Norm(root);
        lock (gate)
        {
            if (building.TryGetValue(root, out ix))
                return "building\t" + Interlocked.Read(ref ix.cFiles) + "\t" + Interlocked.Read(ref ix.cDirs) + "\t" + Interlocked.Read(ref ix.cBytes) + "\t" + Interlocked.Read(ref ix.cNoAccess) + "\t" + Enc(ix.current) + "\t" + (open.TryGetValue(root, out old) ? Ms(old.builtAt) : 0);
            if (!open.TryGetValue(root, out ix)) return "none";
            int na = 0;
            for (int i = 0; i < ix.n; i++) if (ix.flag[i] == 1) na++;
            return "ready\t" + ix.tFiles[0] + "\t" + ix.tDirs[0] + "\t" + ix.tSize[0] + "\t" + na + "\t" + Ms(ix.builtAt);
        }
    }

    public static string Cancel(string root)
    {
        FolgaIndex ix;
        lock (gate) if (building.TryGetValue(Norm(root), out ix)) ix.stop = true;
        return "";
    }

    static FolgaIndex Get(string path)
    {
        foreach (var ix in open.Values) if (ix.Holds(path)) return ix;
        return null;
    }

    public static string Query(string cmd, string[] a)
    {
        lock (gate)
        {
            if (cmd == "sizes")
            {
                // um pedido pode misturar unidades: responde na mesma ordem
                var res = new string[a.Length];
                var groups = new Dictionary<FolgaIndex, List<int>>();
                for (int i = 0; i < a.Length; i++)
                {
                    var g = Get(a[i]);
                    if (g == null) { res[i] = "-"; continue; }
                    List<int> l;
                    if (!groups.TryGetValue(g, out l)) groups[g] = l = new List<int>();
                    l.Add(i);
                }
                foreach (var kv in groups)
                {
                    var some = kv.Key.Sizes(kv.Value.ConvertAll(delegate(int i) { return a[i]; }).ToArray());
                    for (int i = 0; i < some.Length; i++) res[kv.Value[i]] = some[i];
                }
                return string.Join("\n", res) + "\n";
            }
            if (cmd == "tree") { var ix = Get(a[0]); return ix == null ? "" : ix.Tree(a[0]); }
            if (cmd == "large") { var ix = Get(a[0]); return ix == null ? "" : ix.Large(a[0], long.Parse(a[1])); }
            var names = new HashSet<string>(a[1].Split('|'));
            if (cmd == "dev") { var ix = Get(a[2]); return ix == null ? "" : ix.Dev(a[2], int.Parse(a[0]), names, a[3] == "1"); }
            if (cmd == "touched")
            {
                var o = new StringBuilder();
                for (int i = 2; i < a.Length; i++) { var ix = Get(a[i]); o.Append(ix == null ? "-\n" : ix.Touched(new[] { a[i] }, int.Parse(a[0]), names)); }
                return o.ToString();
            }
            throw new ArgumentException(cmd);
        }
    }

    /// Grava os índices abertos (ao sair, para a próxima abertura partir daqui).
    public static string SaveAll()
    {
        lock (gate) foreach (var ix in open.Values) try { ix.Save(); } catch { }
        return "";
    }
}
