package com.sanakaprix.sanaka;

import android.security.keystore.*;
import android.util.Base64;
import java.io.*;
import java.security.KeyStore;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

final class VncListener {
    private static final String KEY="sanaka.vnc.1";
    private static synchronized SecretKey key() throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
        if(store.containsAlias(KEY))return (SecretKey)store.getKey(KEY,null);
        KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(KEY,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }
    private static byte[] scope(String id,JSONObject cfg)throws Exception{
        int port=cfg.getInt("port");if(port<1024||port>65535)throw new IOException("VNC 端口无效");
        return (id+"/"+port+"/"+cfg.getBoolean("lan")).getBytes(UTF_8);
    }
    static String seal(String id,JSONObject cfg)throws Exception{
        String password=cfg.getString("password");if(!password.matches("[!-~]{1,8}"))throw new IOException("VNC 密码无效");
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,key());cipher.updateAAD(scope(id,cfg));
        return Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP)+":"+Base64.encodeToString(cipher.doFinal(password.getBytes(UTF_8)),Base64.NO_WRAP);
    }
    static Process start(Engine engine,String id,String config)throws Exception{
        if(config==null||config.isEmpty())return null;
        JSONObject cfg=new JSONObject(config);if(!cfg.optBoolean("enabled"))return null;
        byte[] binding=scope(id,cfg);
        boolean anonymous="none".equals(cfg.optString("auth"))&&"".equals(cfg.getString("credential"));
        String password="";
        if(!anonymous)try{
            String[] blob=cfg.getString("credential").split(":");
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(blob[0],Base64.DEFAULT)));
            cipher.updateAAD(binding);password=new String(cipher.doFinal(Base64.decode(blob[1],Base64.DEFAULT)),UTF_8);
            if(!password.matches("[!-~]{1,8}"))throw new IOException();
        }catch(Exception e){throw new IOException("请在本机重新设置 VNC 密码");}
        Process p=new ProcessBuilder(new File(engine.lib,"libsanaka-folder.so").getPath(),"--vnc").start();
        try{
            JSONObject input=new JSONObject().put("lan",cfg.getBoolean("lan")).put("port",cfg.getInt("port")).put("socket",engine.screen.getAbsolutePath()).put("password",password).put("anonymous",anonymous);
            p.getOutputStream().write((input+"\n").getBytes(UTF_8));p.getOutputStream().flush();
            if(!"READY".equals(new BufferedReader(new InputStreamReader(p.getInputStream(),UTF_8)).readLine()))throw new IOException();
            return p;
        }catch(Exception e){p.destroy();throw new IOException("外部 VNC 启动失败，请检查端口是否被占用");}
    }
}
