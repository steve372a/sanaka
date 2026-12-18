"""DXVK Native 1.9.2b texture fallback for mobile GPUs without BC support."""
def replace(source, token, value):
    if source.count(token)!=1: raise RuntimeError('Unexpected DXVK source: '+token)
    return source.replace(token,value)

def formats(change):
    change('src/d3d9/d3d9_format.h',lambda s:s.replace('    D3D9ConversionFormat_Count','    D3D9ConversionFormat_BC1, D3D9ConversionFormat_BC2, D3D9ConversionFormat_BC3,\n    D3D9ConversionFormat_Count').replace('bool m_dfSupport;', 'bool m_nativeBC;\n    bool m_dfSupport;'))
    change('src/d3d9/d3d9_format.cpp',lambda s:replace(s.replace('m_dfSupport = options.', 'm_nativeBC = adapter->features().core.features.textureCompressionBC;\n    m_dfSupport = options.'), 'D3D9_VK_FORMAT_MAPPING mapping = ConvertFormatUnfixed(Format);', """D3D9_VK_FORMAT_MAPPING mapping = ConvertFormatUnfixed(Format);
    if (!m_nativeBC && Format>=D3D9Format::DXT1 && Format<=D3D9Format::DXT5) {
      auto kind = Format==D3D9Format::DXT1 ? D3D9ConversionFormat_BC1 :
                  Format<=D3D9Format::DXT3 ? D3D9ConversionFormat_BC2 : D3D9ConversionFormat_BC3;
      mapping.ConversionFormatInfo = {kind,1,VK_FORMAT_R8G8B8A8_UNORM,VK_FORMAT_R8G8B8A8_SRGB};
    }"""))
    change('src/d3d9/d3d9_common_texture.cpp',lambda s:replace(s.replace('m_mapping.ConversionFormatInfo.FormatType != D3D9ConversionFormat_None)', 'm_mapping.ConversionFormatInfo.FormatType != D3D9ConversionFormat_None && m_mapping.ConversionFormatInfo.FormatType < D3D9ConversionFormat_BC1)'), 'imageInfo.viewFormats     = m_mapping.Formats;', '''static const VkFormat rgba[] = {VK_FORMAT_R8G8B8A8_UNORM,VK_FORMAT_R8G8B8A8_SRGB};
      imageInfo.viewFormats = m_mapping.ConversionFormatInfo.FormatType>=D3D9ConversionFormat_BC1 ? rgba : m_mapping.Formats;'''))

def adapter(s):
    return replace(s,'return CheckDeviceVkFormat(mapping.FormatColor, Usage, RType);',"""if (mapping.ConversionFormatInfo.FormatType>=D3D9ConversionFormat_BC1) {
      if (rt || ds || (Usage & D3DUSAGE_AUTOGENMIPMAP)) return D3DERR_NOTAVAILABLE;
      return CheckDeviceVkFormat(srgb ? mapping.ConversionFormatInfo.FormatSrgb : mapping.ConversionFormatInfo.FormatColor, Usage, RType);
    }
    return CheckDeviceVkFormat(mapping.FormatColor, Usage, RType);""")

def device(s):
    s='#include "sanaka_bc.h"\n'+s
    # A decoded image cannot be copied back to the smaller DXT staging buffer.
    s=replace(s, 'if (unlikely(wasWrittenByGPU)) {', 'if (unlikely(wasWrittenByGPU)) {\n          if (formatMapping.ConversionFormatInfo.FormatType>=D3D9ConversionFormat_BC1) return D3DERR_INVALIDCALL;')
    for texture,extent in [('dstTextureInfo','copyExtent'),('dstTexInfo','scaledAlignedBoxExtent')]:
        token='pitch, pitch * '+('texLevelBlockCount' if texture=='dstTextureInfo' else 'texLevelExtentBlockCount')+'.height);\n'
        # Restrict the substitution to the upload routine.
        start=s.index('D3D9DeviceEx::'+('UpdateSurface(' if texture=='dstTextureInfo' else 'UpdateTexture('))
        pos=s.index(token,start)+len(token)
        s=s[:pos]+f"""
        auto conversion={texture}->GetFormatMapping().ConversionFormatInfo.FormatType;
        if (conversion>=D3D9ConversionFormat_BC1) {{
          auto e={extent};
          auto decoded=AllocTempBuffer<false>(4ull*e.width*e.height*e.depth);
          sanakaDecodeBC(decoded.mapPtr,slice.mapPtr,1+conversion-D3D9ConversionFormat_BC1,e.width,e.height,e.depth);
          slice=std::move(decoded);
        }}
"""+s[pos:]
    return replace(s,'if (likely(convertFormat.FormatType == D3D9ConversionFormat_None)) {',"""if (convertFormat.FormatType >= D3D9ConversionFormat_BC1) {
      VkExtent3D e=image->mipLevelExtent(subresource.mipLevel);
      unsigned kind=1+convertFormat.FormatType-D3D9ConversionFormat_BC1;
      if ((kind==1?8ull:16ull)*((e.width+3)/4)*((e.height+3)/4)*e.depth>srcSlice.length) return D3DERR_INVALIDCALL;
      auto decoded=AllocTempBuffer<false>(4ull*e.width*e.height*e.depth);
      sanakaDecodeBC(decoded.mapPtr,srcSlice.mapPtr,kind,e.width,e.height,e.depth);
      EmitCs([image,subresourceLayers,e,buf=decoded.slice](DxvkContext* ctx){
        ctx->copyBufferToImage(image,subresourceLayers,{0,0,0},e,buf.buffer(),buf.offset(),0,0);
      });
    } else if (likely(convertFormat.FormatType == D3D9ConversionFormat_None)) {""")
