#define _POSIX_C_SOURCE 200809L
#include <stdbool.h>
// Standalone NNRt test. No model or input files and no execution on default device.
#include <neural_network_runtime/neural_network_runtime.h>
#include <stdio.h>
#include <stdint.h>
#include <ctype.h>
#include <string.h>
#include <math.h>
#include <time.h>
enum { N = 4096 };
static const char *classify(const char *name) {
    char lower[96]={0};
    if (!name) return "UNKNOWN";
    for (unsigned i=0; i+1<sizeof lower && name[i]; i++) lower[i]=(char)tolower((unsigned char)name[i]);
    if (strstr(lower,"npu")) return "NPU";
    if (strstr(lower,"hiai")) return "HIAI";
    if (strstr(lower,"davinci")) return "DAVINCI";
    if (strstr(lower,"ascend")) return "ASCEND";
    return "UNKNOWN";
}
static float sample(unsigned i,unsigned pass){return ((int)((i*17u+pass*113u)%511u)-255)/32.0f;}
static long long micros(void){struct timespec t; clock_gettime(CLOCK_MONOTONIC,&t);return (long long)t.tv_sec*1000000LL+t.tv_nsec/1000;}
static int run(size_t id,const char *label,OH_NN_OperationType op,char *report,size_t cap) {
    OH_NNModel *m=NULL; OH_NNCompilation *c=NULL; OH_NNExecutor *e=NULL;
    NN_TensorDesc *d=NULL; NN_Tensor *x=NULL,*y=NULL;
    uint32_t input=0,output=1,nops=0; int32_t shape[]={1,64,64,1}; const bool *supported=NULL;
    OH_NN_UInt32Array inputs={&input,1},outputs={&output,1},params={NULL,0};
    const char *operation=op==OH_NN_OPS_RELU?"RELU":"ABS";
    const char *step="CREATE"; int code=0,success=0; size_t sx=0,sy=0;
    long long dt=0,proof=0; float *a=NULL,*b=NULL;
#define CALL(stage, expr) do { step=stage; code=(int)(expr); if(code!=OH_NN_SUCCESS) goto done; } while(0)
#define REQUIRE(stage, expr) do { if(!(expr)){step=stage;code=-1;goto done;} } while(0)
    m=OH_NNModel_Construct();d=OH_NNTensorDesc_Create(); REQUIRE("CREATE",m&&d);
    CALL("TYPE",OH_NNTensorDesc_SetDataType(d,OH_NN_FLOAT32));
    CALL("SHAPE",OH_NNTensorDesc_SetShape(d,shape,4));
    CALL("FORMAT",OH_NNTensorDesc_SetFormat(d,OH_NN_FORMAT_NHWC));
    for(int i=0;i<2;i++) {
        CALL("TENSOR",OH_NNModel_AddTensorToModel(m,d));
        CALL("KIND",OH_NNModel_SetTensorType(m,i,OH_NN_TENSOR));
    }
    CALL("OP",OH_NNModel_AddOperation(m,op,&params,&inputs,&outputs));
    CALL("PORTS",OH_NNModel_SpecifyInputsAndOutputs(m,&inputs,&outputs));
    CALL("FINISH",OH_NNModel_Finish(m));
    CALL("QUERY",OH_NNModel_GetAvailableOperations(m,id,&supported,&nops));
    // A successful query can yield no table. In that case the explicitly
    // selected accelerator must still build, run and pass both full comparisons.
    // Never use the default device, ignore an explicit rejection or trust a malformed table.
    REQUIRE("NONDEFAULT",id!=0);
    REQUIRE("QUERY_SHAPE",nops==0 || (nops==1 && supported!=NULL));
    if(nops==1) { REQUIRE("UNSUPPORTED",supported[0]); }
    c=OH_NNCompilation_Construct(m); REQUIRE("COMPILER",c);
    CALL("DEVICE",OH_NNCompilation_SetDevice(c,id));
    CALL("BUILD",OH_NNCompilation_Build(c));
    e=OH_NNExecutor_Construct(c); REQUIRE("EXECUTOR",e);
    x=OH_NNTensor_Create(id,d); y=OH_NNTensor_Create(id,d); REQUIRE("ALLOC",x&&y);
    CALL("XSIZE",OH_NNTensor_GetSize(x,&sx));CALL("YSIZE",OH_NNTensor_GetSize(y,&sy));
    REQUIRE("SIZE",sx>=N*sizeof(float)&&sy>=N*sizeof(float));
    a=OH_NNTensor_GetDataBuffer(x);b=OH_NNTensor_GetDataBuffer(y);REQUIRE("BUFFER",a&&b&&a!=b);
    for(unsigned pass=0;pass<2;pass++) {
        for(unsigned i=0;i<N;i++){a[i]=sample(i,pass);b[i]=NAN;}
        long long start=micros();
        CALL("RUN",OH_NNExecutor_RunSync(e,&x,1,&y,1));dt+=micros()-start;
        for(unsigned i=0;i<N;i++){
            float v=sample(i,pass),expected=op==OH_NN_OPS_RELU?(v<0?0:v):fabsf(v);
            REQUIRE("COMPARE",isfinite(b[i]) && b[i]==expected);
            proof+=(long long)(b[i]*32)*(i+1);
        }
    }
    success=1;
done:
    if(y)OH_NNTensor_Destroy(&y);
    if(x)OH_NNTensor_Destroy(&x);
    if(e)OH_NNExecutor_Destroy(&e);
    if(c)OH_NNCompilation_Destroy(&c);
    if(d)OH_NNTensorDesc_Destroy(&d);
    if(m)OH_NNModel_Destroy(&m);
    if(success)snprintf(report,cap,"PASS %s %s %d 2 %lld %lld",label,operation,N,dt,proof);
    else snprintf(report,cap,"FAIL %s %s %s %d",label,operation,step,code);
    return success;
}
void duo_query(char *out,size_t capacity){
    const size_t *devices=NULL;uint32_t count=0,acc=0,known=0;char report[128]={0};
    int rc=OH_NNDevice_GetAllDevicesID(&devices,&count);
    if(rc!=OH_NN_SUCCESS || count>64 || (!devices && count)){snprintf(out,capacity,"ENUM %d %u",rc,count);return;}
    for(uint32_t i=0;i<count;i++){
        OH_NN_DeviceType type=OH_NN_OTHERS;const char *name=NULL;
        if(OH_NNDevice_GetType(devices[i],&type)!=OH_NN_SUCCESS || type!=OH_NN_ACCELERATOR)continue;
        acc++;
        if(OH_NNDevice_GetName(devices[i],&name)!=OH_NN_SUCCESS)continue;
        const char *label=classify(name);if(!strcmp(label,"UNKNOWN"))continue;
        known++;
        if(run(devices[i],label,OH_NN_OPS_RELU,report,sizeof report)||run(devices[i],label,OH_NN_OPS_ABS,report,sizeof report))break;
    }
    if(known)snprintf(out,capacity,"%s",report);
    else snprintf(out,capacity,"NO_NPU %u %u",count,acc);
}
