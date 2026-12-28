#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <time.h>
#include <EGL/egl.h>
#include <GLES2/gl2.h>
#include <multimedia/player_framework/native_avcodec_videoencoder.h>
#include <multimedia/player_framework/native_avcodec_videodecoder.h>
#include <multimedia/player_framework/native_avcapability.h>
#include <multimedia/player_framework/native_avbuffer.h>
#include <multimedia/player_framework/native_avformat.h>
enum {W=640,H=384,N=12};
static long ms(void){struct timespec t;clock_gettime(CLOCK_MONOTONIC,&t);return t.tv_sec*1000+t.tv_nsec/1000000;}

#include <stdarg.h>
#include <stdatomic.h>
#include <napi/native_api.h>
static char trace[8192];
static atomic_int busy=0;
static uint8_t plane[N][W*H];
static void record(const char *fmt,...){
 size_t n=strlen(trace);va_list v;va_start(v,fmt);vsnprintf(trace+n,sizeof(trace)-n,fmt,v);va_end(v);
}
#define printf record
static int gpu(void){
 EGLDisplay d=eglGetDisplay(EGL_DEFAULT_DISPLAY);
 EGLConfig cfg; EGLint count=0, a[]={EGL_SURFACE_TYPE,EGL_PBUFFER_BIT,EGL_RENDERABLE_TYPE,EGL_OPENGL_ES2_BIT,EGL_RED_SIZE,8,EGL_GREEN_SIZE,8,EGL_BLUE_SIZE,8,EGL_NONE}, size[]={EGL_WIDTH,W,EGL_HEIGHT,H,EGL_NONE}, attrs[]={EGL_CONTEXT_CLIENT_VERSION,2,EGL_NONE};
 EGLContext c=EGL_NO_CONTEXT;EGLSurface s=EGL_NO_SURFACE;
 int status=1;
 if(!eglInitialize(d,0,0))return 1;
 if(!eglChooseConfig(d,a,&cfg,1,&count)||!count)goto release;
 c=eglCreateContext(d,cfg,EGL_NO_CONTEXT,attrs);s=eglCreatePbufferSurface(d,cfg,size);
 if(c==EGL_NO_CONTEXT||s==EGL_NO_SURFACE||!eglMakeCurrent(d,s,s,c)){status=2;goto release;}
 const char *renderer=(const char*)glGetString(GL_RENDERER);
 if(!renderer||!glGetString(GL_VENDOR)){status=3;goto release;}
 printf("renderer=%s vendor=%s\n",renderer,glGetString(GL_VENDOR));
 int sw=strstr(renderer,"SwiftShader")||strstr(renderer,"llvmpipe")||strstr(renderer,"softpipe");
 static unsigned char px[W*H*4];long t=ms();int bad=0;
 
 glDisable(GL_DITHER);glViewport(0,0,W,H);
 const char *vs="attribute vec2 pos;void main(){gl_Position=vec4(pos,0.,1.);}";
 const char *fs="precision highp float;uniform float cut;void main(){float x=step(cut,gl_FragCoord.x);gl_FragColor=vec4(1.-x,0.,x,1.);}";
 GLuint v=glCreateShader(GL_VERTEX_SHADER),f=glCreateShader(GL_FRAGMENT_SHADER),pr=glCreateProgram();
 glShaderSource(v,1,&vs,NULL);glCompileShader(v);glShaderSource(f,1,&fs,NULL);glCompileShader(f);
 glAttachShader(pr,v);glAttachShader(pr,f);glBindAttribLocation(pr,0,"pos");glLinkProgram(pr);glUseProgram(pr);
 GLint link=0;glGetProgramiv(pr,GL_LINK_STATUS,&link);if(!link){status=6;goto release;}
 GLfloat xy[]={-1,-1,3,-1,-1,3};glVertexAttribPointer(0,2,GL_FLOAT,GL_FALSE,0,xy);glEnableVertexAttribArray(0);
 GLint loc=glGetUniformLocation(pr,"cut");if(loc<0){status=7;goto release;}

 for(int i=0;i<N;i++){
  int split=64+32*i;glUniform1f(loc,(float)split);glDrawArrays(GL_TRIANGLES,0,3);
  glReadPixels(0,0,W,H,GL_RGBA,GL_UNSIGNED_BYTE,px);
  if(glGetError()!=GL_NO_ERROR){status=4;goto release;}
  for(int j=0;j<W*H;j++){plane[i][j]=40+(px[4*j]*170+127)/255;int r=(j%W<split)?255:0;bad+=px[4*j]!=r||px[4*j+1]!=0||px[4*j+2]!=255-r;}
 }
 printf("egl_frames=%d mismatch=%d ms=%ld software_hint=%d\n",N,bad,ms()-t,sw);
 status=bad||sw?5:0;
release:
 if(c!=EGL_NO_CONTEXT && eglGetCurrentContext()==c)eglMakeCurrent(d,EGL_NO_SURFACE,EGL_NO_SURFACE,EGL_NO_CONTEXT);
 if(s!=EGL_NO_SURFACE)eglDestroySurface(d,s);
 if(c!=EGL_NO_CONTEXT)eglDestroyContext(d,c);
 eglTerminate(d);return status;
}
static struct {uint8_t bytes[256*1024];OH_AVCodecBufferAttr a;} pkt[32];
static int packets=0;
#define OP(fn,...) (enc?OH_VideoEncoder_##fn(__VA_ARGS__):OH_VideoDecoder_##fn(__VA_ARGS__))
#define CHECK(q) do{if(!(q)){printf("failed_line=%d code=%d\n",__LINE__,rc);goto end;}}while(0)

static int dimensions(OH_AVCodec *codec,int enc,int *stride,int *slice){
 OH_AVFormat *format=enc?OH_VideoEncoder_GetInputDescription(codec):OH_VideoDecoder_GetOutputDescription(codec);
 if(!format)return 0;
 int32_t st=0,sl=0,w=0,h=0,l=0,r=W-1,t=0,b=H-1,pixel=0;
 OH_AVFormat_GetIntValue(format,OH_MD_KEY_VIDEO_STRIDE,&st);
 OH_AVFormat_GetIntValue(format,OH_MD_KEY_VIDEO_SLICE_HEIGHT,&sl);
 OH_AVFormat_GetIntValue(format,OH_MD_KEY_PIXEL_FORMAT,&pixel);
 OH_AVFormat_GetIntValue(format,OH_MD_KEY_WIDTH,&w);OH_AVFormat_GetIntValue(format,OH_MD_KEY_HEIGHT,&h);
 if(!enc){
  OH_AVFormat_GetIntValue(format,OH_MD_KEY_VIDEO_CROP_LEFT,&l);
  OH_AVFormat_GetIntValue(format,OH_MD_KEY_VIDEO_CROP_TOP,&t);
  OH_AVFormat_GetIntValue(format,OH_MD_KEY_VIDEO_CROP_RIGHT,&r);
  OH_AVFormat_GetIntValue(format,OH_MD_KEY_VIDEO_CROP_BOTTOM,&b);
 }
 OH_AVFormat_Destroy(format);
 printf("nv12=%d shape=%dx%d stride=%d slice=%d crop=%d,%d,%d,%d\n",pixel,w,h,st,sl,l,t,r,b);
 if(w!=W||h!=H||l||t||r!=W-1||b!=H-1||st<W||sl<H||st>4096||sl>4096||(sl%2)||pixel!=AV_PIXEL_FORMAT_NV12)return 0;
 *stride=st;*slice=sl;return 1;
}
static int run(int enc){
 int stride=0,slice=0;
 int rc=0,pass=0,started=0,in=0,out=0,eos=0,got=0;
 OH_AVCodec *codec=NULL;OH_AVFormat *fmt=NULL;
 OH_AVCapability *cap=OH_AVCodec_GetCapabilityByCategory("video/avc",enc,HARDWARE);
 CHECK(cap&&OH_AVCapability_IsHardware(cap));const char *name=OH_AVCapability_GetName(cap);CHECK(name);
 printf("%s=%s capability_hardware=1\n",enc?"encoder":"decoder",name);
 codec=OP(CreateByName,name);CHECK(codec);fmt=OH_AVFormat_Create();CHECK(fmt);
 CHECK(OH_AVFormat_SetIntValue(fmt,OH_MD_KEY_WIDTH,W)&&OH_AVFormat_SetIntValue(fmt,OH_MD_KEY_HEIGHT,H));
 CHECK(OH_AVFormat_SetIntValue(fmt,OH_MD_KEY_PIXEL_FORMAT,AV_PIXEL_FORMAT_NV12)&&OH_AVFormat_SetIntValue(fmt,OH_MD_KEY_ENABLE_SYNC_MODE,1));
 if(enc){CHECK(OH_AVFormat_SetDoubleValue(fmt,OH_MD_KEY_FRAME_RATE,24));CHECK(OH_AVFormat_SetLongValue(fmt,OH_MD_KEY_BITRATE,1500000));}
 CHECK((rc=OP(Configure,codec,fmt))==0);CHECK((rc=OP(Prepare,codec))==0);CHECK((rc=OP(Start,codec))==0);started=1;
 long t=ms();
 while(ms()-t<8000&&!got){
  uint32_t index;
  if(!eos){
   rc=OP(QueryInputBuffer,codec,&index,3000);
   if(rc==0){
    OH_AVBuffer *b=OP(GetInputBuffer,codec,index);CHECK(b);
    uint8_t *ptr=OH_AVBuffer_GetAddr(b);int len=OH_AVBuffer_GetCapacity(b);CHECK(ptr&&len>0);
    OH_AVCodecBufferAttr a={0};
    if(in==(enc?N:packets)){a.flags=AVCODEC_BUFFER_FLAGS_EOS;eos=1;}
    else if(enc){
     if(!stride)CHECK(dimensions(codec,enc,&stride,&slice));
     CHECK(len>=stride*slice*3/2);memset(ptr,128,stride*slice*3/2);
     for(int y=0;y<H;y++)memcpy(ptr+y*stride,plane[in]+y*W,W);
     a.pts=(int64_t)in*1000000/24;a.size=stride*slice*3/2;in++;
    }else{a=pkt[in].a;CHECK(a.size<=len);memcpy(ptr,pkt[in].bytes,a.size);in++;}
    CHECK((rc=OH_AVBuffer_SetBufferAttr(b,&a))==0);CHECK((rc=OP(PushInputBuffer,codec,index))==0);
   }else CHECK(rc==AV_ERR_TRY_AGAIN_LATER);
  }
  rc=OP(QueryOutputBuffer,codec,&index,4000);
  if(rc==AV_ERR_STREAM_CHANGED){if(!enc)stride=0;continue;}
  if(rc==AV_ERR_TRY_AGAIN_LATER)continue;
  CHECK(rc==0);
  OH_AVBuffer *b=OP(GetOutputBuffer,codec,index);CHECK(b);OH_AVCodecBufferAttr a;
  CHECK((rc=OH_AVBuffer_GetBufferAttr(b,&a))==0);got=(a.flags&AVCODEC_BUFFER_FLAGS_EOS)!=0;
  CHECK(a.size>=0);
  if(a.size>0){
   uint8_t *ptr=OH_AVBuffer_GetAddr(b);CHECK(ptr&&a.offset>=0&&(int64_t)a.size+a.offset<=OH_AVBuffer_GetCapacity(b));ptr+=a.offset;
   if(enc){
    CHECK(packets<32&&a.size<=(int)sizeof(pkt[0].bytes));memcpy(pkt[packets].bytes,ptr,a.size);a.offset=0;a.flags&=~AVCODEC_BUFFER_FLAGS_EOS;pkt[packets++].a=a;
    if(!(a.flags&AVCODEC_BUFFER_FLAGS_CODEC_DATA))out++;
   }else{
    if(!stride)CHECK(dimensions(codec,enc,&stride,&slice));
    CHECK(out<N&&a.size>=(H-1)*stride+W);
    CHECK(a.pts>=0&&llabs(a.pts-(int64_t)out*1000000/24)<=1);
    long delta=0;int worst=0;
    for(int y=0;y<H;y++)for(int x=0;x<W;x++){
     int diff=abs((int)ptr[y*stride+x]-plane[out][y*W+x]);delta+=diff;if(diff>worst)worst=diff;
    }
    printf("frame=%d pts=%lld Y_MAE=%.3f max=%d\n",out,(long long)a.pts,(double)delta/(W*H),worst);
    CHECK(delta<=W*H*4&&worst<=32);out++;
   }
  }
  CHECK((rc=OP(FreeOutputBuffer,codec,index))==0);
 }
 printf("mode=%s frames=%d eos=%d ms=%ld\n",enc?"encode":"decode",out,got,ms()-t);pass=in==(enc?N:packets)&&out==N&&got&&eos;
end:
 if(started)OP(Stop,codec);
 if(codec)OP(Destroy,codec);
 if(fmt)OH_AVFormat_Destroy(fmt);
 return !pass;
}

#include "reference.h"
static int reference_decode(void){
 _Static_assert(sizeof(positions)/sizeof(*positions)==N+1,"reference count");
 printf("decoder input=independent synthetic Annex B\n");
 packets=0;
 for(int i=0;i<N;i++){
  unsigned size=positions[i+1]-positions[i];
  if(positions[i+1]>sizeof(avc)||!size||size>sizeof(pkt[0].bytes))return 1;
  memcpy(pkt[i].bytes,avc+positions[i],size);
  pkt[i].a=(OH_AVCodecBufferAttr){.pts=(int64_t)i*1000000/24,.size=(int32_t)size,
    .offset=0,.flags=i?0:AVCODEC_BUFFER_FLAGS_SYNC_FRAME};
  packets++;
 }
 return run(0);
}
typedef struct {napi_async_work work;napi_deferred deferred;} Lab;
static void execute(napi_env env,void *opaque){
 (void)env;(void)opaque;
 packets=0;trace[0]=0;int a=gpu();
 printf("EGL readback=%d error=%x\n",a,eglGetError());
 if(a){printf("No verified GL pattern. Separate CPU pattern for codecs.\n");for(int i=0;i<N;i++)for(int j=0;j<W*H;j++)plane[i][j]=(j%W<64+32*i)?210:40;}
 int b=run(1);
 int loop=2;
 if(!b){printf("decoder input=local encoder\n");loop=run(0);}
 int dec=loop?reference_decode():0;
 printf("GL pixels=%s AVC enc=%s dec=%s loop=%s\n",a?"not verified":"matched",b?"unconfirmed":"hardware verified",dec?"unconfirmed":"hardware verified",loop?"not verified":"matched");
}
static void complete(napi_env env,napi_status status,void *opaque){
 Lab *l=opaque;napi_value result;
 napi_create_string_utf8(env,status==napi_ok?trace:"Cancelled",NAPI_AUTO_LENGTH,&result);
 napi_resolve_deferred(env,l->deferred,result);napi_delete_async_work(env,l->work);free(l);atomic_store(&busy,0);
}
static napi_value launch(napi_env env,napi_callback_info info){
 (void)info;
 if(atomic_exchange(&busy,1)){napi_throw_error(env,NULL,"busy");return NULL;}
 Lab *l=calloc(1,sizeof(*l));napi_value promise,title;
 if(!l||napi_create_promise(env,&l->deferred,&promise)!=napi_ok||
  napi_create_string_utf8(env,"MediaLab",NAPI_AUTO_LENGTH,&title)!=napi_ok||
  napi_create_async_work(env,NULL,title,execute,complete,l,&l->work)!=napi_ok||napi_queue_async_work(env,l->work)!=napi_ok){
  if(l&&l->work)napi_delete_async_work(env,l->work);
  free(l);atomic_store(&busy,0);napi_throw_error(env,NULL,"dispatch");return NULL;
 }
 return promise;
}
static napi_value init(napi_env env,napi_value exports){
 napi_value f;napi_create_function(env,"run",NAPI_AUTO_LENGTH,launch,NULL,&f);napi_set_named_property(env,exports,"run",f);return exports;
}
static napi_module mod={.nm_version=1,.nm_register_func=init,.nm_modname="lab"};
__attribute__((constructor)) static void attach(void){napi_module_register(&mod);}
