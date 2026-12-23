// Leitor rápido da unidade inteira (C# 5, compilado pelo Add-Type do PowerShell 5.1). É a única parte do índice
// que roda elevada, pelo UAC, a cada pedido da pessoa. Só lê: abre a unidade para leitura, percorre a tabela de
// arquivos do NTFS ($MFT) em blocos grandes e manda o resumo por um pipe com nome sorteado, criado pelo folga
// sem elevação. Não grava arquivo nenhum e não aceita comando: termina quando acaba ou quando o pipe fecha.
//
// Contagem igual à da varredura comum: não entra em junction nem symlink ("name surrogate"), cada nome de um
// hardlink conta na pasta dele, e o índice desconta os repetidos.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

public static class FolgaMft
{
    const int CHUNK = 4 << 20, ROOT = 5, FIRST_USER = 24;
    const long BIG = 100L * 1024 * 1024;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle CreateFileW(string name, uint access, uint share, IntPtr sec, uint disp, uint flags, IntPtr tmpl);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetFilePointerEx(SafeFileHandle h, long to, out long now, uint how);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool ReadFile(SafeFileHandle h, byte[] buf, int len, out int got, IntPtr ov);

    struct Extent { public long Vcn, Lcn, Len; }
    struct Name { public int Parent; public string Text; }
    /// O que se sabe de um arquivo; os que não cabem num registro só chegam em partes.
    class Rec
    {
        public int No; public long Frn, Mtime, Size, Alloc; public uint Tag; public bool Dir, Base, Parts;
        public List<Name> Names = new List<Name>(1);
    }
    class Folder { public long Frn, Mtime, Size, Alloc, Newest; public int Parent = -1, Files; public string Name; }
    class Big { public int Dir; public string Name; public long Size, Alloc, Mtime; }

    static int bpr;
    static long bpc;
    static readonly List<Extent> runs = new List<Extent>();
    static readonly Dictionary<int, Folder> folders = new Dictionary<int, Folder>();
    static readonly Dictionary<int, Rec> parts = new Dictionary<int, Rec>();
    static readonly List<Big> bigs = new List<Big>();
    static readonly List<Rec> linked = new List<Rec>();
    static long cFiles, cDirs, cBytes;

    /// volume: "\\\\.\\C:" ou, nos testes, um arquivo com a imagem de um disco NTFS.
    static SafeFileHandle Open(string volume)
    {
        var h = CreateFileW(volume, 0x80000000, 7, IntPtr.Zero, 3, 0, IntPtr.Zero);
        if (h.IsInvalid) throw new IOException("unidade: " + Marshal.GetLastWin32Error());
        return h;
    }

    static void ReadAt(SafeFileHandle h, long at, byte[] buf, int len)
    {
        long now; int got;
        if (!SetFilePointerEx(h, at, out now, 0) || !ReadFile(h, buf, len, out got, IntPtr.Zero) || got != len) throw new IOException("leitura: " + Marshal.GetLastWin32Error());
    }

    static ushort U2(byte[] b, int i) { return (ushort)(b[i] | b[i + 1] << 8); }
    static int I4(byte[] b, int i) { return BitConverter.ToInt32(b, i); }
    static long I8(byte[] b, int i) { return BitConverter.ToInt64(b, i); }
    static long Ms(long ft) { return ft <= 0 ? 0 : (ft - 116444736000000000L) / 10000; }

    /// Devolve ao fim de cada setor os 2 bytes que o NTFS troca para conferir a gravação. false = não é um registro.
    static bool Fix(byte[] b, int at)
    {
        if (I4(b, at) != 0x454C4946) return false; // "FILE"
        int us = U2(b, at + 4), count = U2(b, at + 6);
        if (us + count * 2 > bpr || (count - 1) * 512 > bpr) return false;
        for (int i = 1; i < count; i++)
        {
            int end = at + i * 512 - 2;
            if (b[end] != b[at + us] || b[end + 1] != b[at + us + 1]) return false;
            b[end] = b[at + us + i * 2]; b[end + 1] = b[at + us + i * 2 + 1];
        }
        return true;
    }

    static void AddRuns(byte[] b, int attr)
    {
        long vcn = I8(b, attr + 16), lcn = 0;
        for (int i = attr + U2(b, attr + 32); b[i] != 0; )
        {
            int nl = b[i] & 15, no = b[i] >> 4; i++;
            long len = 0, off = 0;
            for (int k = 0; k < nl; k++) len |= (long)b[i++] << (8 * k);
            for (int k = 0; k < no; k++) off |= (long)b[i++] << (8 * k);
            if (no > 0 && no < 8 && (b[i - 1] & 0x80) != 0) off -= 1L << (8 * no);
            lcn += off;
            runs.Add(new Extent { Vcn = vcn, Lcn = lcn, Len = len });
            vcn += len;
        }
    }

    static long Where(long offset)
    {
        foreach (var r in runs) if (offset >= r.Vcn * bpc && offset < (r.Vcn + r.Len) * bpc) return r.Lcn * bpc + offset - r.Vcn * bpc;
        throw new IOException("tabela incompleta");
    }

    /// Onde a própria tabela está no disco. Quando está muito fragmentada, a lista continua em outros registros.
    static long FindTable(SafeFileHandle h, long start)
    {
        var b = new byte[Math.Max(bpr, 4096)];
        ReadAt(h, start, b, b.Length);
        if (!Fix(b, 0)) throw new IOException("tabela ilegivel");
        var more = new List<int>(); long valid = 0;
        for (int a = U2(b, 20); I4(b, a) != -1; a += I4(b, a + 4))
        {
            int type = I4(b, a);
            if (type == 0x80 && b[a + 9] == 0) { AddRuns(b, a); valid = I8(b, a + 56); }
            if (type != 0x20) continue;
            byte[] list; int from, to;
            if (b[a + 8] == 0) { list = b; from = a + U2(b, a + 20); to = from + I4(b, a + 16); }
            else
            {
                int keep = runs.Count;
                AddRuns(b, a);
                var own = runs.GetRange(keep, runs.Count - keep);
                runs.RemoveRange(keep, runs.Count - keep);
                to = (int)I8(b, a + 48); from = 0;
                var all = new MemoryStream();
                foreach (var r in own) { var p = new byte[r.Len * bpc]; ReadAt(h, r.Lcn * bpc, p, p.Length); all.Write(p, 0, p.Length); }
                list = all.ToArray();
            }
            for (int i = from; i + 26 <= to && U2(list, i + 4) > 0; i += U2(list, i + 4))
                if (I4(list, i) == 0x80 && list[i + 6] == 0) { int no = I4(list, i + 16); if (no != 0 && !more.Contains(no)) more.Add(no); }
        }
        foreach (int no in more)
        {
            var x = new byte[b.Length];
            ReadAt(h, Where((long)no * bpr) / 4096 * 4096, x, x.Length);
            int at = (int)(Where((long)no * bpr) % 4096);
            if (!Fix(x, at)) throw new IOException("tabela ilegivel");
            for (int a = at + U2(x, at + 20); I4(x, a) != -1; a += I4(x, a + 4)) if (I4(x, a) == 0x80 && x[a + 9] == 0) AddRuns(x, a);
        }
        runs.Sort(delegate(Extent x, Extent y) { return x.Vcn.CompareTo(y.Vcn); });
        return valid;
    }

    static Rec Parse(byte[] b, int at, int no)
    {
        if (!Fix(b, at)) return null;
        int flags = U2(b, at + 22);
        if ((flags & 1) == 0) return null; // apagado
        long owner = I8(b, at + 32);
        var r = new Rec { Base = owner == 0, Dir = (flags & 2) != 0 };
        r.No = r.Base ? no : (int)(owner & 0xFFFFFFFF);
        r.Frn = r.Base ? (long)U2(b, at + 16) << 48 | (uint)no : owner;
        int end = at + Math.Min(bpr, I4(b, at + 24));
        for (int a = at + U2(b, at + 20); a + 24 <= end && I4(b, a) != -1; )
        {
            int type = I4(b, a), len = I4(b, a + 4);
            if (len < 24 || a + len > at + bpr) break;
            bool inside = b[a + 8] == 0;
            int c = inside ? a + U2(b, a + 20) : 0;
            switch (type)
            {
                case 0x10: r.Mtime = Ms(I8(b, c + 8)); break;
                case 0x20: r.Parts = true; break;
                case 0x30:
                    uint fa = (uint)I4(b, c + 56);
                    if ((fa & 0x400) != 0 && r.Tag == 0) r.Tag = (uint)I4(b, c + 60);
                    if (b[c + 65] == 2) break; // só o nome curto do DOS
                    r.Names.Add(new Name { Parent = I4(b, c), Text = Encoding.Unicode.GetString(b, c + 66, b[c + 64] * 2) });
                    break;
                case 0x80:
                    if (b[a + 9] != 0) break; // outro fluxo do mesmo arquivo
                    if (inside) { r.Size = I4(b, a + 16); r.Alloc = (r.Size + 7) & ~7L; }
                    else if (I8(b, a + 16) == 0) { r.Size = I8(b, a + 48); r.Alloc = (U2(b, a + 12) & 0x8001) != 0 ? I8(b, a + 64) : I8(b, a + 40); }
                    break;
                case 0xC0: if (inside) r.Tag = (uint)I4(b, c); break;
            }
            a += len;
        }
        return r;
    }

    static Folder At(int no) { Folder f; if (!folders.TryGetValue(no, out f)) folders[no] = f = new Folder(); return f; }

    static bool IsSpecial(string nm, long sz)
    {
        if (sz >= BIG) return true;
        int dot = nm.LastIndexOf('.');
        if (dot < 0 || nm.Length - dot > 12) return false;
        switch (nm.Substring(dot).ToLowerInvariant()) { case ".hprof": case ".dmp": case ".gguf": case ".safetensors": return true; }
        return false;
    }

    static void Take(Rec r)
    {
        if (r.Names.Count == 0 || (r.No < FIRST_USER && r.No != ROOT) || (r.Tag & 0x20000000) != 0) return;
        if (r.Dir)
        {
            var f = At(r.No);
            f.Frn = r.Frn; f.Mtime = r.Mtime; f.Name = r.Names[0].Text; f.Parent = r.No == ROOT ? -1 : r.Names[0].Parent;
            cDirs++;
            return;
        }
        foreach (var nm in r.Names)
        {
            var f = At(nm.Parent);
            f.Files++; f.Size += r.Size; f.Alloc += r.Alloc;
            if (r.Mtime > f.Newest) f.Newest = r.Mtime;
            if (IsSpecial(nm.Text, r.Size)) bigs.Add(new Big { Dir = nm.Parent, Name = nm.Text, Size = r.Size, Alloc = r.Alloc, Mtime = r.Mtime });
        }
        if (r.Names.Count > 1) linked.Add(r);
        cFiles++; cBytes += r.Size;
    }

    static void Merge(Rec r)
    {
        if (r.Base && !r.Parts) { Take(r); return; }
        Rec p;
        if (!parts.TryGetValue(r.No, out p)) { parts[r.No] = r; return; }
        p.Names.AddRange(r.Names);
        if (r.Base) { p.Base = true; p.Dir = r.Dir; p.Frn = r.Frn; }
        if (r.Mtime > 0) p.Mtime = r.Mtime;
        if (r.Tag != 0) p.Tag = r.Tag;
        if (r.Size > 0) { p.Size = r.Size; p.Alloc = r.Alloc; }
    }

    static void Text(BinaryWriter w, string s) { w.Write((ushort)s.Length); w.Write(Encoding.Unicode.GetBytes(s)); }

    /// drive: "C:"; pipe: nome do pipe que o folga abriu. 0 = tudo lido e entregue.
    public static int Run(string drive, string pipe)
    {
        if (drive.Length != 2 || !char.IsLetter(drive[0]) || drive[1] != ':') return 2;
        // Identification: quem está do outro lado não pode agir com a permissão deste processo
        using (var p = new NamedPipeClientStream(".", pipe, PipeDirection.Out, PipeOptions.None, TokenImpersonationLevel.Identification))
            return Read(@"\\.\" + drive, p, delegate { p.Connect(10000); });
    }

    /// Lê o volume e escreve o resumo em `to`; `ready` é chamado quando a tabela já foi achada.
    public static int Read(string volume, Stream to, Action ready)
    {
        long valid;
        runs.Clear(); folders.Clear(); parts.Clear(); bigs.Clear(); linked.Clear(); cFiles = cDirs = cBytes = 0;
        using (var h = Open(volume))
        {
            var boot = new byte[4096];
            ReadAt(h, 0, boot, boot.Length);
            if (Encoding.ASCII.GetString(boot, 3, 4) != "NTFS") return 4;
            int per = boot[13], rec = (sbyte)boot[64];
            bpc = U2(boot, 11) * (long)(per > 128 ? 1 << (256 - per) : per);
            bpr = rec < 0 ? 1 << -rec : (int)(rec * bpc);
            if (bpr < 1024 || bpr > 4096 || bpc < bpr) return 4;
            valid = FindTable(h, I8(boot, 48) * bpc);
        }
        ready();
        using (var w = new BinaryWriter(new BufferedStream(to, 1 << 20), Encoding.Unicode))
        {
            w.Write((byte)1); w.Flush();
            Scan(volume, valid, w);
            foreach (var r in parts.Values) if (r.Base) Take(r);
            Send(w);
        }
        return 0;
    }

    static void Scan(string volume, long valid, BinaryWriter w)
    {
        // cada bloco: onde começa na tabela, onde está no disco e quanto tem
        var jobs = new List<long[]>();
        foreach (var r in runs)
            for (long o = 0; o < r.Len * bpc && r.Vcn * bpc + o < valid; o += CHUNK)
                jobs.Add(new[] { r.Vcn * bpc + o, r.Lcn * bpc + o, Math.Min(CHUNK, r.Len * bpc - o) });
        int next = -1, alive = Math.Max(2, Math.Min(8, Environment.ProcessorCount));
        Exception bad = null;
        object gate = new object();
        var ts = new Thread[alive];
        for (int i = 0; i < ts.Length; i++)
        {
            ts[i] = new Thread(delegate()
            {
                try
                {
                    var b = new byte[CHUNK];
                    var found = new List<Rec>(CHUNK / bpr);
                    using (var h = Open(volume))
                        for (int k; bad == null && (k = Interlocked.Increment(ref next)) < jobs.Count; )
                        {
                            var j = jobs[k];
                            ReadAt(h, j[1], b, (int)j[2]);
                            found.Clear();
                            for (int at = 0; at + bpr <= j[2]; at += bpr)
                            {
                                var r = Parse(b, at, (int)((j[0] + at) / bpr));
                                if (r != null) found.Add(r);
                            }
                            lock (gate) foreach (var r in found) Merge(r);
                        }
                }
                catch (Exception e) { bad = e; }
                Interlocked.Decrement(ref alive);
            });
            ts[i].IsBackground = true;
            ts[i].Start();
        }
        while (Thread.VolatileRead(ref alive) > 0)
        {
            Thread.Sleep(100);
            // se o folga fechou, esta gravação falha e o leitor termina
            w.Write((byte)2); w.Write(cFiles); w.Write(cDirs); w.Write(cBytes); w.Flush();
        }
        if (bad != null) throw bad;
    }

    static void Send(BinaryWriter w)
    {
        w.Write((byte)3);
        int c = 0;
        foreach (var f in folders.Values) if (f.Name != null) c++;
        w.Write(c);
        foreach (var kv in folders)
        {
            var f = kv.Value;
            if (f.Name == null) continue;
            w.Write(kv.Key); w.Write(f.Parent); w.Write(f.Frn); w.Write(f.Mtime); w.Write(f.Files); w.Write(f.Size); w.Write(f.Alloc); w.Write(f.Newest);
            Text(w, f.Name);
        }
        w.Write(bigs.Count);
        foreach (var f in bigs) { w.Write(f.Dir); Text(w, f.Name); w.Write(f.Size); w.Write(f.Alloc); w.Write(f.Mtime); }
        w.Write(linked.Count);
        foreach (var r in linked)
        {
            w.Write(r.Frn); w.Write(r.Size); w.Write(r.Alloc); w.Write(r.Names.Count);
            foreach (var nm in r.Names) w.Write(nm.Parent);
        }
        w.Write((byte)9);
    }
}
