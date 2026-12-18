using System;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;
using System.Windows.Forms;

// Desktop host only. The guest shell integration is native Win32.
class SanakaFiles {
    [ComImport,Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem {
        void BindToHandler();void GetParent();
        void GetDisplayName(uint format,[MarshalAs(UnmanagedType.LPWStr)] out string path);
    }
    [ComImport,Guid("11a66efa-382e-451a-9234-1e0e12ef3085"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellLibrary {
        void LoadLibraryFromItem(IShellItem item,uint mode);
        void LoadLibraryFromKnownFolder();void AddFolder();void RemoveFolder();void GetFolders();void ResolveFolder();
        void GetDefaultSaveFolder(int type,ref Guid iid,out IShellItem item);
    }
    [DllImport("shell32.dll",CharSet=CharSet.Unicode,PreserveSig=false,ExactSpelling=true)]
    static extern void SHCreateItemFromParsingName(string path,IntPtr context,ref Guid iid,out IShellItem item);
    // A library can span several volumes. Ask Explorer for the chosen write location.
    static string LibraryTarget(string path){
        if(String.IsNullOrEmpty(path)||!path.EndsWith(".library-ms",StringComparison.OrdinalIgnoreCase))return path;
        Guid iid=typeof(IShellItem).GUID;
        IShellItem item=null,dest=null;IShellLibrary library=null;
        try{
            SHCreateItemFromParsingName(path,IntPtr.Zero,ref iid,out item);
            library=(IShellLibrary)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("d9b3211d-e57f-4426-aaef-30a806add397")));
            library.LoadLibraryFromItem(item,0);
            library.GetDefaultSaveFolder(1,ref iid,out dest);
            string result;dest.GetDisplayName(0x80058000,out result);return result;
        }finally{
            if(dest!=null)Marshal.ReleaseComObject(dest);
            if(library!=null)Marshal.ReleaseComObject(library);
            if(item!=null)Marshal.ReleaseComObject(item);
        }
    }
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h,uint type);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder name,int max);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    static string B64(string s){return Convert.ToBase64String(Encoding.UTF8.GetBytes(s));}
    static string Decode(string s){return Encoding.UTF8.GetString(Convert.FromBase64String(s));}
    static object Prop(object o,string key,params object[] args){return o.GetType().InvokeMember(key,BindingFlags.GetProperty|BindingFlags.InvokeMethod,null,o,args);}
    static string ClassName(IntPtr hwnd){StringBuilder name=new StringBuilder(256);GetClassName(hwnd,name,256);return name.ToString();}
    static string[] ClipboardPaths(){StringCollection list=Clipboard.GetFileDropList();string[] a=new string[list.Count];list.CopyTo(a,0);return a;}
    static bool Local(string p){return !String.IsNullOrEmpty(p)&&((p.Length>=3&&p[1]==':'&&p[2]=='\\')||p.StartsWith(@"\\"))&&Directory.Exists(p);}
    static string Folder(Point p,bool paste,bool source,out string[] selected){
        selected=new string[0];IntPtr w=paste?GetForegroundWindow():GetAncestor(WindowFromPoint(p),2);
        string cls=ClassName(w),folder=null;object doc=null;
        if(cls=="Progman"||cls=="WorkerW")folder=Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        else if(cls=="CabinetWClass"||cls=="ExploreWClass"){
            object shell=Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
            object windows=Prop(shell,"Windows");int count=Convert.ToInt32(Prop(windows,"Count"));
            for(int i=0;i<count;i++){
                object item=Prop(windows,"Item",i);if(item==null||Convert.ToInt64(Prop(item,"HWND"))!=w.ToInt64())continue;
                doc=Prop(item,"Document");folder=Convert.ToString(Prop(Prop(Prop(doc,"Folder"),"Self"),"Path"));break;
            }
        }
        folder=LibraryTarget(folder);
        if(!Local(folder)||paste)return Local(folder)?folder:null;
        AutomationElement elem=AutomationElement.FromPoint(new System.Windows.Point(p.X,p.Y));
        bool pane=false;string name=null;
        for(int i=0;i<14&&elem!=null;i++,elem=TreeWalker.RawViewWalker.GetParent(elem)){
            ControlType type=elem.Current.ControlType;
            if(type==ControlType.ListItem||type==ControlType.DataItem)name=elem.Current.Name;
            if(type==ControlType.List||type==ControlType.DataGrid||elem.Current.ClassName=="SHELLDLL_DefView"||elem.Current.ClassName=="ItemsView"){pane=true;break;}
            // Explorer 7 exposes a read-only name cell as UIProperty/Edit inside its list item.
            if(type==ControlType.Header||type==ControlType.HeaderItem||type==ControlType.TreeItem||
                (type==ControlType.Edit&&elem.Current.ClassName!="UIProperty")||type==ControlType.ToolBar)return null;
        }
        if(!pane||source&&String.IsNullOrEmpty(name))return null;
        if(source){
            List<string> result=new List<string>();
            if(doc!=null){
                object items=Prop(doc,"SelectedItems");int n=Convert.ToInt32(Prop(items,"Count"));
                for(int j=0;j<n;j++){string f=Convert.ToString(Prop(Prop(items,"Item",j),"Path"));if(File.Exists(f)||Directory.Exists(f))result.Add(f);}
            }
            else if(elem!=null){
                object pattern;if(elem.TryGetCurrentPattern(SelectionPattern.Pattern,out pattern))foreach(AutomationElement a in ((SelectionPattern)pattern).Current.GetSelection()){
                    string f=Child(folder,a.Current.Name);if(File.Exists(f)||Directory.Exists(f))result.Add(f);
                    else foreach(string candidate in Directory.GetFiles(folder))if(String.Equals(Path.GetFileNameWithoutExtension(candidate),a.Current.Name,StringComparison.OrdinalIgnoreCase)){result.Add(candidate);break;}
                }
            }
            selected=result.ToArray();return folder;
        }
        if(!String.IsNullOrEmpty(name)){
            string sub=Child(folder,name);return Directory.Exists(sub)?sub:null;
        }
        return folder;
    }
    static string Target(Point p,bool paste){try{string[] unused;return Folder(p,paste,false,out unused);}catch{return null;}}
    static string Child(string root,string name){
        foreach(string part in name.Split('/')){
            if(part.Length==0||part=="."||part==".."||part.IndexOfAny(Path.GetInvalidFileNameChars())>=0||part.EndsWith(".")||part.EndsWith(" "))throw new IOException();
            root=Path.Combine(root,part);
            if((Directory.Exists(root)||File.Exists(root))&&(File.GetAttributes(root)&FileAttributes.ReparsePoint)!=0)throw new IOException();
        }return root;
    }
    [STAThread] internal static int Main(string[] args){
        try{
            try{SetProcessDPIAware();}catch{}
            if(args.Length==0)return 1;
                if(args[0]=="--read"){foreach(string path in ClipboardPaths())Console.WriteLine(B64(path));return 0;}
                if(args[0]=="--write"){StringCollection list=new StringCollection();string line;while((line=Console.ReadLine())!=null)if(line.Length>0)list.Add(Decode(line));Clipboard.SetFileDropList(list);return 0;}
                if(args[0]=="--track"){
                    DateTime end=DateTime.UtcNow.AddMinutes(2);
                    if(GetAsyncKeyState(27)<0)return 1;
                    while(GetAsyncKeyState(1)<0){if(GetAsyncKeyState(27)<0||DateTime.UtcNow>end)return 1;Thread.Sleep(8);}
                    Point release=Cursor.Position;string folder=Target(release,false);if(folder==null)return 1;Console.WriteLine(B64(folder));return 0;
                }
                if(args[0]=="--test"){Child(Path.GetTempPath(),"test/f.txt");try{Child(Path.GetTempPath(),"../escape");return 1;}catch(IOException){Console.WriteLine("OK");return 0;}}
                return 1;
        }catch(Exception){return 1;}
    }
}
