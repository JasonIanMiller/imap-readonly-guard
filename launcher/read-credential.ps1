# Reads one GENERIC credential from Windows Credential Manager and writes its secret to
# stdout as base64(UTF-8), with no newline. Writes nothing else to stdout. Never logs the value.
# Exit codes: 0 ok, 2 not found, 3 empty, 1 anything else.
param([Parameter(Mandatory = $true)][string]$Target)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # keep progress records off stderr
try {
    Add-Type -Namespace ImapMcp -Name CredReader -MemberDefinition @'
[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
public struct CREDENTIAL {
    public uint Flags;
    public uint Type;
    public string TargetName;
    public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist;
    public uint AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias;
    public string UserName;
}
[DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool CredRead(string target, uint type, uint reservedFlag, out IntPtr credential);
[DllImport("advapi32.dll", EntryPoint = "CredFree")]
public static extern void CredFree(IntPtr buffer);
'@

    $CRED_TYPE_GENERIC = 1
    $ptr = [IntPtr]::Zero
    if (-not [ImapMcp.CredReader]::CredRead($Target, $CRED_TYPE_GENERIC, 0, [ref]$ptr)) {
        [Console]::Error.WriteLine("credential '$Target' not found in Windows Credential Manager")
        exit 2
    }
    try {
        $cred = [Runtime.InteropServices.Marshal]::PtrToStructure($ptr, [type][ImapMcp.CredReader+CREDENTIAL])
        if ($cred.CredentialBlobSize -eq 0) {
            [Console]::Error.WriteLine("credential '$Target' has an empty secret")
            exit 3
        }
        $blob = [byte[]]::new($cred.CredentialBlobSize)   # not a cmdlet, so the size is never logged
        [Runtime.InteropServices.Marshal]::Copy($cred.CredentialBlob, $blob, 0, $blob.Length)
        # cmdkey, the Credential Manager dialog and set-credential.ps1 all store UTF-16LE.
        $utf8 = [Text.Encoding]::UTF8.GetBytes([Text.Encoding]::Unicode.GetString($blob))
        [Console]::Out.Write([Convert]::ToBase64String($utf8))
        [Array]::Clear($blob, 0, $blob.Length)
        [Array]::Clear($utf8, 0, $utf8.Length)
    }
    finally {
        [ImapMcp.CredReader]::CredFree($ptr)
    }
    exit 0
}
catch {
    [Console]::Error.WriteLine("credential helper failed: $($_.Exception.GetType().Name)")
    exit 1
}
