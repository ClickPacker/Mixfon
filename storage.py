import os
import re
from concurrent.futures import ThreadPoolExecutor
from tempfile import SpooledTemporaryFile

import boto3
import grpc
from botocore.config import Config
from botocore.exceptions import ClientError
from google.protobuf.wrappers_pb2 import BoolValue, BytesValue, StringValue

BUCKET = os.environ["S3_BUCKET"]


def client(endpoint):
    return boto3.client("s3", endpoint_url=os.environ[endpoint], region_name="us-east-1",
                        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}))


s3 = client("S3_ENDPOINT")
signer = client("S3_PUBLIC_ENDPOINT")


def validate(key, context):
    if not re.fullmatch("[0-9a-f]{32}", key):
        context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Invalid key")


def put(messages, context):
    key = next(messages).value.decode("ascii")
    validate(key, context)
    with SpooledTemporaryFile(max_size=4 << 20) as file:
        for message in messages:
            file.write(message.value)
            if file.tell() > 100 << 20:
                context.abort(grpc.StatusCode.RESOURCE_EXHAUSTED, "Too large")
        file.seek(0)
        mime = dict(context.invocation_metadata())["media-type"]
        s3.upload_fileobj(file, BUCKET, key, ExtraArgs={"ContentType": mime})
    return StringValue(value=key)


def sign(message, context):
    validate(message.value, context)
    return StringValue(value=signer.generate_presigned_url(
        "get_object", Params={"Bucket": BUCKET, "Key": message.value}, ExpiresIn=3600))


def has(message, context):
    validate(message.value, context)
    try:
        s3.head_object(Bucket=BUCKET, Key=message.value)
        return BoolValue(value=True)
    except ClientError as error:
        if error.response["ResponseMetadata"]["HTTPStatusCode"] == 404:
            return BoolValue(value=False)
        raise


if __name__ == "__main__":
    try:
        s3.head_bucket(Bucket=BUCKET)
    except ClientError as error:
        if error.response["ResponseMetadata"]["HTTPStatusCode"] != 404:
            raise
        s3.create_bucket(Bucket=BUCKET)
    server = grpc.server(ThreadPoolExecutor(max_workers=4))
    handlers = {
        "Put": grpc.stream_unary_rpc_method_handler(put, BytesValue.FromString, StringValue.SerializeToString),
        "Sign": grpc.unary_unary_rpc_method_handler(sign, StringValue.FromString, StringValue.SerializeToString),
        "Has": grpc.unary_unary_rpc_method_handler(has, StringValue.FromString, BoolValue.SerializeToString),
    }
    server.add_generic_rpc_handlers((grpc.method_handlers_generic_handler("mixfon.Storage", handlers),))
    server.add_insecure_port("[::]:50051")
    server.start()
    server.wait_for_termination()
