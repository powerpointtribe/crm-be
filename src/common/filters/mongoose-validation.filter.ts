import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus } from '@nestjs/common';
import { Error as MongooseError } from 'mongoose';

/**
 * A value that cannot be stored in a field (for example text where an id is
 * expected) is a problem with the request, not a server fault. Report it as
 * 400 with the field named, instead of an unexplained 500.
 */
@Catch(MongooseError.CastError, MongooseError.ValidationError)
export class MongooseValidationFilter implements ExceptionFilter {
  catch(exception: MongooseError.CastError | MongooseError.ValidationError, host: ArgumentsHost) {
    if (host.getType() !== 'http') throw exception;
    const response = host.switchToHttp().getResponse();
    const message =
      exception instanceof MongooseError.CastError
        ? `Invalid value for "${exception.path}"`
        : Object.values(exception.errors)
            .map((e: any) => (e?.name === 'CastError' ? `Invalid value for "${e.path}"` : e.message))
            .join('; ');
    response.status(HttpStatus.BAD_REQUEST).json({
      statusCode: HttpStatus.BAD_REQUEST,
      message,
      error: 'Bad Request',
    });
  }
}
